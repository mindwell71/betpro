import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { WalletService } from '../src/wallet/wallet.service';
import { SecretsService } from '../src/secrets/secrets.service';
import { CasinoService, amountToCents, belongsTo, collectionOf, gameName, maskWinner, pickFeatured } from '../src/casino/casino.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
const SECRET = 'whsec_test_0123456789abcdef';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });

async function player(phone: string) {
  const res = await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player' } });
  const token = res.json().token as string;
  const me = (await req('GET', '/api/v1/me', { token })).json();
  return { token, id: me.id as number };
}
async function fund(userId: number, usd: number) {
  const r = await req('POST', `/api/admin/players/${userId}/wallet`, { token: adminToken, body: { type: 'deposit', amountUsd: usd, note: 'cash', requestId: `req-${Date.now()}-${++seq}` } });
  expect(r.statusCode, r.body).toBe(201);
}
async function keys(values: Record<string, string | null>) {
  const [a] = await handle.sql`select id from admin_users limit 1`;
  await app.get(SecretsService).setMany(values, Number(a!.id));
}

/** A stand-in for api.hzura.com that records what it is sent. */
class FakeHzura {
  calls: { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | null }[] = [];
  launchStatus = 200;
  fetch = async (url: string, init: RequestInit = {}) => {
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    this.calls.push({ url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body });
    const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if ((init.headers as Record<string, string>).Authorization !== 'Bearer hz_test_0123456789abcdef') return json(403, { error: 'ip_not_allowed', message: 'Forbidden' });
    if (url.endsWith('/api/v1/casino/providers')) return json(200, { data: [{ id: 'pragmatic', name: 'Pragmatic Play', image: 'https://cdn.hzura.test/p.png' }, { id: 'spribe', name: 'Spribe', image: '' }] });
    if (url.includes('/api/v1/casino/games?'))
      return json(200, {
        data: [
          { id: 'PP-sweetbonanza', name: 'Sweet Bonanza', provider_id: 'pragmatic', provider_name: 'Pragmatic Play', category: 'CASINO/SLOT', images: [{ type: 'thumbnail', url: 'https://cdn.hzura.test/sb.png' }], demo_support: true, supported_devices: ['desktop', 'mobile'], rtp: 96.5, popularity_rank: 0 },
          { id: 'AVR-aviator', name: 'Aviator', provider_id: 'AVR', provider_name: 'Aviator Studio', category: 'CASINO/CRASH', images: [], demo_support: false, supported_devices: ['mobile'], rtp: '97', popularity_rank: null },
          // Spribe's Aviator: kept off the site.
          { id: 'SPB-aviator', name: 'Aviator', provider_id: 'spribe', provider_name: 'Spribe', category: 'CASINO/CRASH', images: [], demo_support: false, supported_devices: ['mobile'], rtp: '97', popularity_rank: 1 },
        ],
        pagination: { page: 1, limit: 48, total: 3, total_pages: 1 },
      });
    if (/\/api\/v1\/casino\/games\/[^/]+\/launch$/.test(url)) return this.launchStatus === 200 ? json(200, { url: `https://games.hzura.test/play?mode=${body?.mode}` }) : json(this.launchStatus, { error: 'launch_unavailable', message: 'x' });
    return json(404, { error: 'not_found' });
  };
}

let fake: FakeHzura;
let casino: CasinoService;

/** HZURA calling our wallet, signed like HZURA signs. */
async function hz(body: Record<string, unknown>, opts: { secret?: string; ts?: number } = {}) {
  const raw = JSON.stringify(body);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', opts.secret ?? SECRET).update(`${ts}.${raw}`).digest('hex');
  return app.inject({ method: 'POST', url: '/api/casino/hzura/wallet', payload: raw, headers: { 'content-type': 'application/json', 'x-hzura-timestamp': ts, 'x-hzura-signature': sig } });
}

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', PUBLIC_SITE_URL: 'https://bet.example' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  wallet = app.get(WalletService);
  casino = app.get(CasinoService);
});
afterAll(async () => {
  // Leave no casino keys behind for the next test file (other apps load keys when they start).
  if (handle) await handle.sql`truncate app_secrets`;
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate casino_transactions, app_secrets, app_settings, ledger_entries, ledger_transactions, wallet_accounts, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'owner' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
  fake = new FakeHzura();
  (casino as unknown as { fetchFn: typeof fetch }).fetchFn = fake.fetch as unknown as typeof fetch;
  await keys({ HZURA_API_KEY: 'hz_test_0123456789abcdef', HZURA_SIGNING_SECRET: SECRET });
});

describe('HZURA casino', () => {
  it('amounts are read exactly as cents', () => {
    expect(amountToCents('12.50')).toBe(1250);
    expect(amountToCents('0.00')).toBe(0);
    expect(amountToCents(3)).toBe(300);
    expect(amountToCents('1.239')).toBe(123);
    expect(amountToCents('-1')).toBeNull();
    expect(amountToCents('1e3')).toBeNull();
  });

  it('puts crash/flying and fast games in their own groups', () => {
    const g = (name: string, category: string | null = null) => ({ name, category }) as Parameters<typeof collectionOf>[0];
    for (const n of ['Aviator', 'Navigator', 'Aviatrix', 'Spaceman', 'JetX', 'Rocketman', 'Lucky Jet', 'Zeppelin']) expect(collectionOf(g(n, 'CASINO/SLOT'))).toBe('crash');
    expect(collectionOf(g('Anything', 'CASINO/CRASH'))).toBe('crash');
    for (const n of ['Mines', 'Plinko', 'Dice', 'Hilo', 'Keno']) expect(collectionOf(g(n))).toBe('fast');
    expect(collectionOf(g('Sweet Bonanza', 'CASINO/SLOT'))).toBeNull();
    for (const n of ['Chicken Road', 'Chicken Road 2', 'Chicken Road Gold', 'ChickenRoad']) expect(collectionOf(g(n, 'CASINO/CRASH'))).toBe('chicken');
    expect(belongsTo(g('Chicken Road', 'CASINO/CRASH'), 'crash')).toBe(false);
    expect(maskWinner('+263771234533')).toBe('263***533');
    expect(maskWinner('12')).toBe('***');
    // Other groups: a game can be in more than one (Lightning Roulette is a roulette game and live).
    expect(belongsTo(g('Lightning Roulette', 'CASINO/LIVE'), 'roulette')).toBe(true);
    expect(belongsTo(g('Crazy Time', 'CASINO/LIVE'), 'shows')).toBe(true);
    expect(belongsTo(g('Infinite Blackjack'), 'blackjack')).toBe(true);
    expect(belongsTo(g('Speed Baccarat'), 'baccarat')).toBe(true);
    expect(belongsTo(g('Casino Hold\'em'), 'poker')).toBe(true);
    expect(belongsTo(g('Big Bass Bonanza Megaways', 'CASINO/SLOT'), 'megaways')).toBe(true);
    expect(belongsTo(g('Mega Moolah'), 'jackpots')).toBe(true);
    expect(belongsTo(g('Bingo Blast'), 'lottery')).toBe(true);
    expect(belongsTo(g('Sweet Bonanza', 'CASINO/SLOT'), 'roulette')).toBe(false);
    // Crash and fast games stay in their own group only.
    expect(belongsTo(g('Aviator'), 'fast')).toBe(false);
  });

  it('a site button opens the exact game, preferring one with a picture (Navigator from any provider)', () => {
    const n = (id: string, name: string, image: string | null, providerId = 'x', providerName = 'X') => ({ id, name, image, providerId, providerName });
    const noPic = n('A-nav', 'Navigator', null);
    const pic = n('B-nav', 'Navigator', 'https://cdn.hzura.test/nav.png', 'solidicon', 'Solidicon');
    const deluxe = n('C-nav', 'Navigator Deluxe', 'https://cdn.hzura.test/deluxe.png');
    expect(pickFeatured([deluxe, noPic, pic], 'navigator')?.id).toBe('B-nav');
    expect(pickFeatured([deluxe, noPic], 'navigator')?.id).toBe('A-nav'); // exact name still wins
    expect(pickFeatured([deluxe], 'navigator')?.id).toBe('C-nav');
    expect(pickFeatured([n('S', 'Aviator', 'https://cdn.hzura.test/s.png', 'spribe', 'Spribe')], 'aviator')).toBeNull();
  });

  it('lists providers and games, and launches demo for anyone and real money for players only', async () => {
    expect((await req('GET', '/api/v1/casino/status')).json()).toEqual({ available: true, realMoney: true, currency: 'USD' });
    expect((await req('GET', '/api/v1/casino/providers')).json()).toEqual([
      { id: 'pragmatic', name: 'Pragmatic Play', image: 'https://cdn.hzura.test/p.png' },
      { id: 'spribe', name: 'Spribe', image: null },
    ]);
    const games = (await req('GET', '/api/v1/casino/games?provider=pragmatic&search=sweet&device=mobile')).json();
    expect(games.games[0]).toMatchObject({ id: 'PP-sweetbonanza', name: 'Sweet Bonanza', providerName: 'Pragmatic Play', image: 'https://cdn.hzura.test/sb.png', demo: true, mobile: true, rtp: 96.5 });
    expect(games.games[1]).toMatchObject({ id: 'AVR-aviator', image: null, demo: false, rtp: 97 });
    // Spribe's Aviator is never listed, found or opened.
    expect(games.games.map((g: { id: string }) => g.id)).not.toContain('SPB-aviator');
    expect(games.total).toBe(2);
    expect((await req('POST', '/api/v1/casino/games/SPB-aviator/demo', { body: { device: 'mobile' } })).statusCode).toBe(404);
    const sent = fake.calls.find((c) => c.url.includes('/games?'))!;
    expect(sent.url).toContain('provider=pragmatic');
    expect(sent.url).toContain('currency=USD');
    expect(sent.url).toContain('device=mobile');
    expect(sent.url.startsWith('https://api.hzura.com/')).toBe(true); // live by default
    // Sandbox: the same calls go to HZURA's test API, and the catalogue is fetched again.
    await keys({ HZURA_MODE: 'sandbox' });
    await req('GET', '/api/v1/casino/providers');
    expect(fake.calls.at(-1)!.url.startsWith('https://api-int.hzura.com/api/v1/casino/providers')).toBe(true);
    await keys({ HZURA_MODE: 'live' });

    // Demo: no login needed.
    // The Aviator button finds Aviator Studio's Aviator (never Spribe's).
    expect((await req('GET', '/api/v1/casino/aviator')).json().game).toMatchObject({ id: 'AVR-aviator', name: 'Aviator', providerName: 'Aviator Studio' });
    expect((await req('GET', '/api/v1/casino/featured/aviator')).json().game).toMatchObject({ id: 'AVR-aviator' });
    // Navigator: from any provider; this catalogue has none, so the button keeps its own tile.
    expect((await req('GET', '/api/v1/casino/featured/navigator')).json()).toEqual({ game: null });
    expect((await req('GET', '/api/v1/casino/featured/other')).statusCode).toBe(404);
    // Collections: crash & flying games (Aviator), fast games, nothing else.
    const crash = (await req('GET', '/api/v1/casino/collections/crash')).json();
    expect(crash.label).toBe('Crash & flying games');
    expect(crash.games.map((g: { id: string }) => g.id)).toEqual(['AVR-aviator']);
    expect((await req('GET', '/api/v1/casino/collections/fast')).json().games).toEqual([]);
    expect((await req('GET', '/api/v1/casino/collections/roulette')).json()).toMatchObject({ label: 'Roulette', games: [] });
    expect((await req('GET', '/api/v1/casino/collections/other')).statusCode).toBe(404);
    expect((await req('POST', '/api/v1/casino/games/PP-sweetbonanza/demo', { body: { device: 'mobile' } })).json()).toEqual({ url: 'https://games.hzura.test/play?mode=demo' });
    // Real money needs a login and a verified (active) account.
    expect((await req('POST', '/api/v1/casino/games/PP-sweetbonanza/play', { body: {} })).statusCode).toBe(401);
    const p = await player('+263771500001');
    await handle.sql`update users set status = 'active' where id = ${p.id}`;
    expect((await req('POST', '/api/v1/casino/games/PP-sweetbonanza/play', { token: p.token, body: { device: 'desktop' } })).json()).toEqual({ url: 'https://games.hzura.test/play?mode=real' });
    expect(fake.calls.at(-1)!.body).toEqual({ player_id: `bps-${p.id}`, currency: 'USD', device: 'desktop', mode: 'real', display_name: `Player ${p.id}`, return_url: 'https://bet.example/casino' });
    // A suspended player can't open a real-money game.
    await handle.sql`update users set status = 'suspended' where id = ${p.id}`;
    expect([401, 403]).toContain((await req('POST', '/api/v1/casino/games/PP-sweetbonanza/play', { token: p.token, body: {} })).statusCode);
    // Provider down: players get a plain message.
    fake.launchStatus = 504;
    const r = await req('POST', '/api/v1/casino/games/PP-sweetbonanza/demo', { body: {} });
    expect(r.statusCode).toBe(502);
    expect(r.json().message).toBe('The game provider did not answer in time. Please try again.');
    // No signing secret yet: demo only.
    await keys({ HZURA_SIGNING_SECRET: null });
    expect((await req('GET', '/api/v1/casino/status')).json()).toMatchObject({ available: true, realMoney: false });
    // No key: casino not available.
    await keys({ HZURA_API_KEY: null });
    expect((await req('GET', '/api/v1/casino/status')).json()).toMatchObject({ available: false });
    expect((await req('GET', '/api/v1/casino/games')).json()).toEqual({ games: [], page: 1, totalPages: 1, total: 0 });
    expect((await req('GET', '/api/v1/casino/aviator')).json()).toEqual({ game: null });
    expect((await req('GET', '/api/v1/casino/featured/navigator')).json()).toEqual({ game: null });
  });

  it('Aviator maximum bet: bigger Aviator bets are refused before the round; other games and smaller bets are not', async () => {
    const p = await player('+263771500009');
    await handle.sql`update users set status = 'active' where id = ${p.id}`;
    await fund(p.id, 50);
    // VIP and the daily streak are on: casino bets count for both.
    const rw = await req('PATCH', '/api/admin/rewards', {
      token: adminToken,
      body: {
        vip: { enabled: true, reward: 'cash', freeBetMinOdds: 1.5, freeBetExpiryDays: 7, levels: [{ name: 'Bronze', minWeeklyStakeUsd: 10, cashbackPercent: 1, maxCashbackUsd: 0 }] },
        streak: { enabled: true, minStakeUsd: 0.5, dayRewardsUsd: [0, 0.1], freeBetMinOdds: 1.5, freeBetExpiryDays: 2 },
      },
    });
    expect(rw.statusCode, rw.body).toBe(200);
    const pid = `bps-${p.id}`;
    expect((await req('GET', '/api/admin/casino/limits', { token: adminToken })).json()).toEqual({ aviatorMaxBetCents: 0 });
    const set = await req('PUT', '/api/admin/casino/limits', { token: adminToken, body: { aviatorMaxBetCents: 200 } });
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json()).toEqual({ aviatorMaxBetCents: 200 });

    const bet = (id: string, amount: string, game: string) => hz({ operation: 'DEBIT', player_id: pid, currency: 'USD', transaction_id: id, amount, reason: 'BET', round_id: `R-${id}`, game_id: game, round_completed: false });
    const big = await bet('AV1', '2.50', 'SPB-aviator');
    expect(big.statusCode).toBe(400);
    expect(big.json()).toMatchObject({ error: 'invalid_request' });
    expect((await bet('AV1', '2.50', 'SPB-aviator')).json()).toMatchObject({ error: 'invalid_request' }); // a retry gets the same answer
    expect(await wallet.balanceCents(p.id)).toBe(5000);
    expect((await bet('AV2', '2.00', 'SPB-aviator')).statusCode).toBe(200); // exactly the maximum
    expect((await bet('NV1', '9.00', 'SPB-navigator')).statusCode).toBe(200); // other games: no Aviator limit
    expect(await wallet.balanceCents(p.id)).toBe(5000 - 200 - 900);
    // 0 removes the limit.
    await req('PUT', '/api/admin/casino/limits', { token: adminToken, body: { aviatorMaxBetCents: 0 } });
    expect((await bet('AV3', '10.00', 'SPB-aviator')).statusCode).toBe(200);
    expect((await req('PUT', '/api/admin/casino/limits', { token: adminToken, body: { aviatorMaxBetCents: -1 } })).statusCode).toBe(400);

    // Every casino bet is on the player's own history, one row per round (and on the admin player page).
    expect((await hz({ operation: 'CREDIT', player_id: pid, currency: 'USD', transaction_id: 'AV2-W', amount: '6.00', reason: 'WIN', round_id: 'R-AV2', game_id: 'SPB-aviator', round_completed: true })).statusCode).toBe(200);
    const h = (await req('GET', '/api/v1/casino/history', { token: p.token })).json();
    expect(h.total).toBe(4);
    const byRound = Object.fromEntries(h.data.map((r: { round: string }) => [r.round, r]));
    expect(byRound['R-AV2']).toMatchObject({ game: 'Aviator', stakeCents: 200, winCents: 600, netCents: 400, result: 'won' });
    expect(byRound['R-NV1']).toMatchObject({ game: 'Navigator', stakeCents: 900, winCents: 0, result: 'lost' });
    expect(byRound['R-AV1']).toMatchObject({ stakeCents: 0, result: 'refused' });
    expect(h.data[0].round).toBe('R-AV2'); // newest activity first
    expect((await req('GET', `/api/admin/casino/players/${p.id}/history`, { token: adminToken })).json().total).toBe(4);
    // Casino bets count as staked: in the reports and on the player's page ($2 + $9 + $10 = $21).
    const rep = (await req('GET', '/api/admin/analytics?period=today', { token: adminToken })).json();
    expect(rep.casino).toMatchObject({ stakesCents: 2_100, winsCents: 600, refundsCents: 0, players: 1 });
    expect(rep.totalStakesCents).toBe(rep.sportsbook.stakesCents - rep.sportsbook.refundsCents + 2_100);
    const pl = (await req('GET', `/api/admin/players/${p.id}`, { token: adminToken })).json();
    expect(pl.money).toMatchObject({ casinoStakedCents: 2_100, sportsStakedCents: 0, totalStakedCents: 2_100 });
    // VIP: this week's stakes include casino bets ($21 → Bronze); the casino bet started a daily streak.
    expect((await req('GET', '/api/v1/rewards', { token: p.token })).json().vip).toMatchObject({ level: 'Bronze', weekStakesCents: 2_100 });
    await expect.poll(async () => (await handle.sql`select streak_day from streak_days where user_id = ${p.id}`).length).toBe(1);
    expect((await req('GET', '/api/v1/casino/history')).statusCode).toBe(401);
  });

  it('seamless wallet: signed calls only; bets, wins and refunds move the main balance exactly once', async () => {
    const p = await player('+263771500002');
    await handle.sql`update users set status = 'active' where id = ${p.id}`;
    await fund(p.id, 20);
    const pid = `bps-${p.id}`;

    // Unsigned, wrongly signed or stale calls are refused.
    expect((await app.inject({ method: 'POST', url: '/api/casino/hzura/wallet', payload: { operation: 'BALANCE', player_id: pid } })).statusCode).toBe(401);
    expect((await hz({ operation: 'BALANCE', player_id: pid }, { secret: 'wrong-secret-0123456789' })).statusCode).toBe(401);
    expect((await hz({ operation: 'BALANCE', player_id: pid }, { ts: Math.floor(Date.now() / 1000) - 400 })).statusCode).toBe(401);

    const bal = await hz({ operation: 'BALANCE', player_id: pid, currency: 'USD' });
    expect(bal.statusCode).toBe(200);
    expect(bal.json()).toEqual({ balance: '20.00' });

    // Bet $5: taken from the main balance; a retry answers the same and moves nothing.
    const bet = { operation: 'DEBIT', player_id: pid, currency: 'USD', transaction_id: 'T1', amount: '5.00', reason: 'BET', round_id: 'R1', game_id: 'PP-sweetbonanza', round_completed: false };
    const b1 = await hz(bet);
    expect(b1.statusCode).toBe(200);
    expect(b1.json()).toMatchObject({ balance: '15.00' });
    expect(b1.json().transaction_id).toMatch(/^bps-\d+$/);
    expect((await hz(bet)).json()).toEqual(b1.json());
    expect(await wallet.balanceCents(p.id)).toBe(1500);

    // Win $12.50.
    const win = { operation: 'CREDIT', player_id: pid, currency: 'USD', transaction_id: 'T2', amount: '12.50', reason: 'WIN', round_id: 'R1', game_id: 'PP-sweetbonanza', round_completed: true };
    expect((await hz(win)).json()).toMatchObject({ balance: '27.50' });
    await hz(win);
    expect(await wallet.balanceCents(p.id)).toBe(2750);
    // The lobby's winners strip: the real win, once, with the number masked.
    expect((await req('GET', '/api/v1/casino/recent-wins')).json()).toEqual([{ player: '263***002', amountCents: 1250 }]);

    // Not enough money: refused, nothing moves, and a retry gets the same refusal.
    const big = { ...bet, transaction_id: 'T3', amount: '100.00' };
    const r = await hz(big);
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ error: 'insufficient_balance' });
    expect((await hz(big)).json()).toMatchObject({ error: 'insufficient_balance' });
    expect(await wallet.balanceCents(p.id)).toBe(2750);

    // Refund of bet T4: once only; a refund for an unknown bet moves nothing.
    await hz({ ...bet, transaction_id: 'T4', amount: '2.00' });
    expect(await wallet.balanceCents(p.id)).toBe(2550);
    const rb = { operation: 'ROLLBACK', player_id: pid, currency: 'USD', transaction_id: 'T5', reference_transaction_id: 'T4', amount: '2.00', reason: 'REFUND', round_id: 'R2' };
    expect((await hz(rb)).json()).toMatchObject({ balance: '27.50' });
    expect((await hz({ ...rb, transaction_id: 'T6' })).json()).toMatchObject({ balance: '27.50' }); // same bet refunded again: nothing
    expect((await hz({ ...rb, transaction_id: 'T7', reference_transaction_id: 'NOPE' })).statusCode).toBe(200);
    expect(await wallet.balanceCents(p.id)).toBe(2750);

    // A refund that arrives before its bet: the late bet is refused and never taken.
    expect((await hz({ ...rb, transaction_id: 'T8', reference_transaction_id: 'T9' })).statusCode).toBe(200);
    const late = await hz({ ...bet, transaction_id: 'T9', amount: '1.00' });
    expect(late.statusCode).toBe(400);
    expect(late.json()).toMatchObject({ error: 'invalid_request' });
    expect(await wallet.balanceCents(p.id)).toBe(2750);

    // Blocked player: bets refused, but wins and refunds are still paid.
    await handle.sql`update users set status = 'suspended' where id = ${p.id}`;
    expect((await hz({ ...bet, transaction_id: 'T10', amount: '1.00' })).json()).toMatchObject({ error: 'player_blocked' });
    expect((await hz({ ...win, transaction_id: 'T11', amount: '1.00' })).statusCode).toBe(200);
    expect(await wallet.balanceCents(p.id)).toBe(2850);

    // Unknown player; wrong currency on a bet.
    expect((await hz({ operation: 'BALANCE', player_id: 'bps-999999' })).json()).toMatchObject({ error: 'player_not_found' });
    await handle.sql`update users set status = 'active' where id = ${p.id}`;
    expect((await hz({ ...bet, transaction_id: 'T12', currency: 'EUR' })).json()).toMatchObject({ error: 'invalid_request' });

    // The ledger shows casino bets, wins and refunds; the admin report adds up.
    const kinds = await handle.sql<{ kind: string; n: string }[]>`select kind::text as kind, count(*)::text as n from ledger_transactions where kind::text like 'casino%' group by kind order by kind::text`;
    expect(kinds).toEqual([{ kind: 'casino_bet', n: '2' }, { kind: 'casino_refund', n: '1' }, { kind: 'casino_win', n: '2' }]);
    const report = (await req('GET', '/api/admin/casino', { token: adminToken })).json();
    expect(report.today).toMatchObject({ betsCents: 700, winsCents: 1350, refundsCents: 200, profitCents: 700 - 200 - 1350, players: 1, bets: 2 });
    // The dashboard: same totals for today, with games, players and the biggest win.
    const dash = (await req('GET', '/api/admin/casino/dashboard?period=today', { token: adminToken })).json();
    expect(dash.totals).toMatchObject({ betsCents: 700, winsCents: 1350, refundsCents: 200, profitCents: -850, marginPct: -170, players: 1, bets: 2, newPlayers: 1, playingNow: 1, biggestWinCents: 1250, refusedBets: 3, rollbacks: 1, averageBetCents: 350 });
    expect(dash.byGame[0]).toMatchObject({ id: 'PP-sweetbonanza', name: 'Sweetbonanza', provider: 'PP', profitCents: -650 });
    expect(dash.topPlayers[0]).toMatchObject({ userId: p.id, profitCents: -850 });
    expect(dash.biggestWinners[0]).toMatchObject({ userId: p.id });
    expect(dash.biggestWins[0]).toMatchObject({ amountCents: 1250, game: 'Sweetbonanza' });
    expect(dash.chart.unit).toBe('day');
    expect(dash.period).toMatchObject({ preset: 'today' });
    expect((await req('GET', '/api/admin/casino/dashboard?period=all_time', { token: adminToken })).json().chart.unit).toBe('month');
    expect((await req('GET', '/api/admin/casino/dashboard?period=custom', { token: adminToken })).statusCode).toBe(400);
    expect((await req('GET', '/api/admin/casino/dashboard', {})).statusCode).toBe(401);
    expect(gameName('SPB-aviator')).toBe('Aviator');
    expect(gameName('PP-sweet_bonanza-1000')).toBe('Sweet Bonanza 1000');
    expect(report.latest.length).toBeGreaterThan(5);
    expect((await req('POST', '/api/admin/casino/test', { token: adminToken })).json()).toEqual({ ok: true, message: 'Connected: 2 game providers available.' });
  });
});

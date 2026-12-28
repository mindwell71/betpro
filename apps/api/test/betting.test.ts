import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let betting: BettingService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const rid = () => `req-${Date.now()}-${++seq}`;

async function player(phone: string, referralCode?: string) {
  const res = await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } });
  const token = res.json().token as string;
  const me = (await req('GET', '/api/v1/me', { token })).json();
  return { token, id: me.id as number };
}

async function deposit(userId: number, usd: number) {
  const res = await req('POST', `/api/admin/players/${userId}/wallet`, { token: adminToken, body: { type: 'deposit', amountUsd: usd, note: 'cash at office', requestId: rid() } });
  expect(res.statusCode).toBe(201);
  return res.json();
}

/** A scheduled match tomorrow with 1X2 (2.00 / 3.00 / 4.00) and Over/Under 2.5 (1.80 / 2.00). */
async function match(name = 'A') {
  const db = handle.db;
  let [sport] = await db.select().from(sports);
  if (!sport) [sport] = await db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football' }).returning();
  const [c] = await db.insert(competitions).values({ sportId: sport!.id, name: 'League' }).returning();
  const [h, a] = await db.insert(teams).values([{ sportId: sport!.id, name: `${name} Home` }, { sportId: sport!.id, name: `${name} Away` }]).returning();
  const [e] = await db
    .insert(events)
    .values({ sportId: sport!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 86_400_000) })
    .returning();
  const [m1] = await db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
  const [m2] = await db.insert(markets).values({ eventId: e!.id, key: 'over_under_2_5', name: 'Total goals 2.5' }).returning();
  const sel = await db
    .insert(selections)
    .values([
      { marketId: m1!.id, label: '1', name: 'Home', odds: '2.000', sortOrder: 0 },
      { marketId: m1!.id, label: 'X', name: 'Draw', odds: '3.000', sortOrder: 1 },
      { marketId: m1!.id, label: '2', name: 'Away', odds: '4.000', sortOrder: 2 },
      { marketId: m2!.id, label: 'Over', name: 'Over 2.5', odds: '1.800', sortOrder: 0 },
      { marketId: m2!.id, label: 'Under', name: 'Under 2.5', odds: '2.000', sortOrder: 1 },
    ])
    .returning();
  const by = (label: string) => sel.find((s) => s.label === label)!;
  return { eventId: e!.id, home: by('1'), draw: by('X'), away: by('2'), over: by('Over'), under: by('Under') };
}

async function finish(eventId: number, home: number, away: number) {
  await handle.sql`update events set status = 'finished', home_score = ${home}, away_score = ${away}, regulation_home_score = ${home}, regulation_away_score = ${away} where id = ${eventId}`;
  return betting.settlePending();
}

const place = (token: string, legs: { selectionId: number; odds: number }[], stake: number, clientRequestId = rid()) =>
  req('POST', '/api/v1/tickets', { token, body: { selections: legs, stake, clientRequestId } });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', LIVE_BET_DELAY_SECONDS: '0.2' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  betting = app.get(BettingService);
  wallet = app.get(WalletService);
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents,
    phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

describe('book a bet', () => {
  it('saves a slip under a code anyone can load, with today\'s prices and closed picks left out', async () => {
    const m1 = await match('Book1');
    const m2 = await match('Book2');
    const sel = (m: Awaited<ReturnType<typeof match>>, s: { id: number }, odds: number) => ({ selectionId: s.id, eventId: m.eventId, eventName: 'X v Y', marketName: 'Match result', label: '1', selectionName: 'Home', odds });
    const booked = await req('POST', '/api/v1/betting/bookings', { body: { selections: [sel(m1, m1.home, 2), sel(m2, m2.over, 1.8)] } });
    expect(booked.statusCode).toBe(201);
    const { code } = booked.json();
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    // Prices move and one market closes before someone loads it.
    await handle.sql`update selections set odds = '2.200' where id = ${m1.home.id}`;
    await handle.sql`update markets set open = false where event_id = ${m2.eventId}`;
    const loaded = (await req('GET', `/api/v1/betting/bookings/${code.toLowerCase()}`)).json();
    expect(loaded).toMatchObject({ code, removed: 1, combos: [] });
    expect(loaded.selections).toHaveLength(1);
    expect(loaded.selections[0]).toMatchObject({ selectionId: m1.home.id, odds: 2.2, eventName: 'X v Y' });
    expect((await req('GET', '/api/v1/betting/bookings/NOPE99')).statusCode).toBe(404);
    expect((await req('POST', '/api/v1/betting/bookings', { body: { selections: [] } })).statusCode).toBe(400);
  });
});

describe('wallet', () => {
  it('starts at $0.00, takes staff deposits, and keeps a double-entry ledger', async () => {
    const p = await player('+263771100001');
    expect((await req('GET', '/api/v1/wallet', { token: p.token })).json()).toEqual({ balanceCents: 0, bonusBalanceCents: 0, currency: 'USD' });
    expect((await deposit(p.id, 25)).balanceCents).toBe(2500);
    // Players do not get their transaction history; staff do (admin player page).
    expect((await req('GET', '/api/v1/wallet/transactions', { token: p.token })).statusCode).toBe(404);
    const history = (await req('GET', `/api/admin/players/${p.id}/wallet`, { token: adminToken })).json().history;
    expect(history.data[0]).toMatchObject({ kind: 'deposit', amountCents: 2500, balanceAfterCents: 2500 });
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('never posts the same request twice', async () => {
    const p = await player('+263771100001');
    const body = { type: 'deposit', amountUsd: 10, note: 'cash', requestId: 'same-request-1' };
    await req('POST', `/api/admin/players/${p.id}/wallet`, { token: adminToken, body });
    const again = (await req('POST', `/api/admin/players/${p.id}/wallet`, { token: adminToken, body })).json();
    expect(again).toEqual({ duplicate: true, balanceCents: 1000 });
  });

  it('cannot debit below zero', async () => {
    const p = await player('+263771100001');
    await deposit(p.id, 5);
    const res = await req('POST', `/api/admin/players/${p.id}/wallet`, { token: adminToken, body: { type: 'debit', amountUsd: 6, note: 'correction', requestId: rid() } });
    expect(res.json().reason).toBe('insufficient_funds');
    expect(await wallet.balanceCents(p.id)).toBe(500);
  });

  it('players cannot use staff money tools', async () => {
    const p = await player('+263771100001');
    expect((await req('POST', `/api/admin/players/${p.id}/wallet`, { token: p.token, body: { type: 'deposit', amountUsd: 1000, note: 'free money', requestId: rid() } })).statusCode).toBe(401);
  });
});

describe('placing tickets', () => {
  it('takes the stake from the wallet and records the ticket', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 20);
    const res = await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 10);
    expect(res.statusCode).toBe(201);
    // $10 @ 2.00 → gross $20, net $10, BetProStar 40% = $4 → customer would receive $16
    expect(res.json()).toMatchObject({ status: 'open', stakeCents: 1000, totalOdds: 2, potentialGrossCents: 2000, potentialPayoutCents: 2000 });
    expect(res.json().selections[0]).toMatchObject({ eventName: 'A Home vs A Away', selectionName: 'A Home', odds: 2, result: 'pending' });
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('builds accumulators across matches', async () => {
    const p = await player('+263771100001');
    const [a, b] = [await match('A'), await match('B')];
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: a.home.id, odds: 2 }, { selectionId: b.over.id, odds: 1.8 }], 5)).json();
    expect(t).toMatchObject({ totalOdds: 3.6, potentialGrossCents: 1800, potentialPayoutCents: 1800 });
  });

  it('refuses when the balance is too low, without creating a ticket', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 1);
    const res = await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5);
    expect(res.json().reason).toBe('insufficient_funds');
    expect((await req('GET', '/api/v1/tickets', { token: p.token })).json().total).toBe(0);
    expect(await wallet.balanceCents(p.id)).toBe(100);
  });

  it('a double tap places one ticket only', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 20);
    const [r1, r2] = await Promise.all([place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5, 'tap-123456'), place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5, 'tap-123456')]);
    expect([r1.statusCode, r2.statusCode].filter((s) => s === 201).length).toBeGreaterThanOrEqual(1);
    expect((await req('GET', '/api/v1/tickets', { token: p.token })).json().total).toBe(1);
    expect(await wallet.balanceCents(p.id)).toBe(1500);
  });

  it('enforces stake limits, max win, one pick per match and open markets', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 600);
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 0.25)).json().reason).toBe('stake_too_low');
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 501)).json().reason).toBe('stake_too_high');
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }, { selectionId: m.over.id, odds: 1.8 }], 5)).json().reason).toBe('same_event');
    await handle.sql`update selections set odds = '1000.000' where id = ${m.away.id}`;
    expect((await place(p.token, [{ selectionId: m.away.id, odds: 1000 }], 10)).json().reason).toBe('max_payout_exceeded');
    await handle.sql`update markets set open = false`;
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().reason).toBe('odds_changed');
  });

  it('tells the player when odds have changed; accepts higher odds automatically', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 20);
    await handle.sql`update selections set odds = '1.900' where id = ${m.home.id}`;
    const res = await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5);
    expect(res.statusCode).toBe(409);
    expect(res.json().changes).toEqual([{ selectionId: m.home.id, odds: 1.9 }]);
    await handle.sql`update selections set odds = '2.100' where id = ${m.home.id}`;
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().totalOdds).toBe(2.1);
  });

  it('no betting once a match has started without live prices', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 20);
    await handle.sql`update events set starts_at = now() - interval '1 minute'`;
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().reason).toBe('odds_changed');
  });
});

describe('live betting', () => {
  const goLive = (eventId: number, freshSecondsAgo = 2) =>
    handle.sql`update events set status = 'live', provider_status = '1H', elapsed_minutes = 30, home_score = 0, away_score = 0, starts_at = now() - interval '30 minutes', live_odds_updated_at = now() - (${freshSecondsAgo} || ' seconds')::interval where id = ${eventId}`;

  it('accepts bets on live matches with fresh prices, after the bet delay', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await goLive(m.eventId);
    const started = Date.now();
    const res = await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5);
    expect(res.statusCode).toBe(201);
    expect(Date.now() - started).toBeGreaterThanOrEqual(200); // bet delay applied
  });

  it('refuses live bets when prices are stale (feed lagging)', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await goLive(m.eventId, 60);
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().reason).toBe('odds_changed');
    // …and the public match list shows its prices with a padlock.
    const pub = (await req('GET', '/api/v1/matches?status=live')).json().data[0];
    expect(pub.mainMarket.selections.every((s: { locked: boolean }) => s.locked)).toBe(true);
  });

  it('refuses a live bet if the price moves during the bet delay', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await goLive(m.eventId);
    const pending = place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5);
    await new Promise((r) => setTimeout(r, 50));
    await handle.sql`update selections set odds = '1.500' where id = ${m.home.id}`;
    const res = await pending;
    expect(res.statusCode).toBe(409);
    expect(await wallet.balanceCents(p.id)).toBe(1000);
  });

  it('refuses suspended selections', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await goLive(m.eventId);
    await handle.sql`update selections set open = false where id = ${m.home.id}`;
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().reason).toBe('odds_changed');
  });
});

describe('live safety: locks and decided markets', () => {
  const goLive = (eventId: number, extra: { minute?: number; status?: string; home?: number; away?: number; goalSecondsAgo?: number | null } = {}) =>
    handle.sql`update events set status = 'live', provider_status = ${extra.status ?? '2H'}, elapsed_minutes = ${extra.minute ?? 60},
      home_score = ${extra.home ?? 0}, away_score = ${extra.away ?? 0}, starts_at = now() - interval '60 minutes', live_odds_updated_at = now(),
      score_changed_at = ${extra.goalSecondsAgo == null ? null : new Date(Date.now() - extra.goalSecondsAgo * 1000).toISOString()} where id = ${eventId}`;
  const over = async (eventId: number) => (await handle.sql`select s.id from selections s join markets m on m.id = s.market_id where m.event_id = ${eventId} and s.label = 'Over'`)[0]!.id as number;

  it('locks prices for a minute after a goal, then unlocks them by itself', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await goLive(m.eventId, { home: 1, goalSecondsAgo: 10 });
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().reason).toBe('odds_changed');
    let detail = (await req('GET', `/api/v1/matches/${m.eventId}`)).json();
    expect(detail.locked).toBe(true);
    expect(detail.markets[0].selections.every((s: { locked: boolean }) => s.locked)).toBe(true);
    await goLive(m.eventId, { home: 1, goalSecondsAgo: 90 });
    detail = (await req('GET', `/api/v1/matches/${m.eventId}`)).json();
    expect(detail.locked).toBe(false);
    expect(detail.markets[0].selections.some((s: { locked: boolean }) => s.locked)).toBe(false);
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).statusCode).toBe(201);
  });

  it('a team leading by 2 goals: its win locks, the other options stay open; unlocks when the lead drops', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 20);
    const sel = async (label: string) => (await handle.sql`select s.id from selections s join markets m on m.id = s.market_id where m.event_id = ${m.eventId} and m.key = '1x2' and s.label = ${label}`)[0]!.id as number;
    const [homeId, awayId] = [await sel('1'), await sel('2')];
    await goLive(m.eventId, { home: 2, away: 0, goalSecondsAgo: 300 });
    let detail = (await req('GET', `/api/v1/matches/${m.eventId}`)).json();
    const locks = () => Object.fromEntries(detail.markets[0].selections.map((s: { label: string; locked: boolean }) => [s.label, s.locked]));
    expect(locks()).toEqual({ '1': true, X: false, '2': false });
    expect((await place(p.token, [{ selectionId: homeId, odds: 2 }], 5)).json().reason).toBe('odds_changed'); // refused
    expect((await place(p.token, [{ selectionId: awayId, odds: 4 }], 5)).statusCode).toBe(201); // the trailing team is still open
    // The away team pulls one back: 2-1, the home win unlocks.
    await goLive(m.eventId, { home: 2, away: 1, goalSecondsAgo: 300 });
    detail = (await req('GET', `/api/v1/matches/${m.eventId}`)).json();
    expect(locks()).toEqual({ '1': false, X: false, '2': false });
    expect((await place(p.token, [{ selectionId: homeId, odds: 2 }], 5)).statusCode).toBe(201);
  });

  it('locks every price for a minute after a red card, and any live price below 1.15', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await goLive(m.eventId);
    await handle.sql`update events set red_card_at = now() - interval '20 seconds' where id = ${m.eventId}`;
    expect((await req('GET', `/api/v1/matches/${m.eventId}`)).json().locked).toBe(true);
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().reason).toBe('odds_changed');
    await handle.sql`update events set red_card_at = now() - interval '2 minutes' where id = ${m.eventId}`;
    expect((await req('GET', `/api/v1/matches/${m.eventId}`)).json().locked).toBe(false);
    // A price that has dropped to 1.10 locks.
    await handle.sql`update selections set odds = '1.100' where id = ${m.home.id}`;
    const one = (await req('GET', `/api/v1/matches/${m.eventId}`)).json().markets[0].selections.find((x: { label: string }) => x.label === '1');
    expect(one).toMatchObject({ odds: 1.1, locked: true });
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 1.1 }], 5)).json().reason).toBe('odds_changed');
  });

  it('closes live betting late in the match and during extra time or penalties', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await goLive(m.eventId, { minute: 86 });
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().reason).toBe('odds_changed');
    await goLive(m.eventId, { minute: 95, status: 'ET' });
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().reason).toBe('odds_changed');
    expect((await req('GET', `/api/v1/matches/${m.eventId}`)).json().locked).toBe(true);
  });

  it('options the score has already decided disappear one by one (correct score)', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    const [cs] = await handle.db.insert(markets).values({ eventId: m.eventId, key: 'correct_score', name: 'Correct score' }).returning();
    const sels = await handle.db
      .insert(selections)
      .values(['0:0', '1:0', '2:0', '0:1'].map((label, i) => ({ marketId: cs!.id, label, name: label, odds: '8.000', sortOrder: i })))
      .returning();
    await goLive(m.eventId, { home: 1, away: 0, goalSecondsAgo: 300 });
    const detail = (await req('GET', `/api/v1/matches/${m.eventId}`)).json();
    const shown = detail.markets.find((x: { key: string }) => x.key === 'correct_score').selections.map((x: { label: string }) => x.label);
    expect(shown).toEqual(['1:0', '2:0']); // 0:0 and 0:1 can no longer happen
    const zero = sels.find((x) => x.label === '0:0')!;
    expect((await place(p.token, [{ selectionId: zero.id, odds: 8 }], 5)).json().reason).toBe('odds_changed');
    expect((await place(p.token, [{ selectionId: sels.find((x) => x.label === '2:0')!.id, odds: 8 }], 5)).statusCode).toBe(201);
  });

  it('admin can keep chosen kinds of market open after the usual cutoff, up to a later minute', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 20);
    const set = (body: unknown) => req('PATCH', '/api/admin/settings/betting', { token: adminToken, body });
    expect((await set({ liveLateMarkets: ['nonsense'] })).statusCode).toBe(400);
    expect((await set({ liveCutoffMinute: 75, liveLateMarkets: ['goals'], liveLateCutoffMinute: 88 })).statusCode).toBe(200);
    await goLive(m.eventId, { minute: 80, home: 1, away: 0, goalSecondsAgo: 300 });
    const detail = (await req('GET', `/api/v1/matches/${m.eventId}`)).json();
    const locked = Object.fromEntries(detail.markets.map((x: { key: string; selections: { locked: boolean }[] }) => [x.key, x.selections.every((s) => s.locked)]));
    expect(locked).toEqual({ '1x2': true, over_under_2_5: false });
    expect(detail.locked).toBe(false);
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json().reason).toBe('odds_changed'); // result: closed at 75'
    expect((await place(p.token, [{ selectionId: m.over.id, odds: 1.8 }], 5)).statusCode).toBe(201); // goals: open until 88'
    await goLive(m.eventId, { minute: 88, home: 1, away: 0, goalSecondsAgo: 300 });
    expect((await place(p.token, [{ selectionId: m.over.id, odds: 1.8 }], 5)).json().reason).toBe('odds_changed');
    await set({ reset: ['liveLateMarkets', 'liveLateCutoffMinute', 'liveCutoffMinute'] });
  });

  it('decided markets disappear and cannot be bet on', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await goLive(m.eventId, { home: 2, away: 1, goalSecondsAgo: 300 });
    const overId = await over(m.eventId);
    const detail = (await req('GET', `/api/v1/matches/${m.eventId}`)).json();
    expect(detail.markets.map((x: { key: string }) => x.key)).toEqual(['1x2']); // Over/Under 2.5 is decided at 3 goals
    expect((await place(p.token, [{ selectionId: overId, odds: 1.8 }], 5)).json().reason).toBe('odds_changed');
    // The match result is not decided until full time.
    expect((await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).statusCode).toBe(201);
  });

  it('before kick-off the match page shows every open market, without padlocks', async () => {
    const m = await match();
    const detail = (await req('GET', `/api/v1/matches/${m.eventId}`)).json();
    expect(detail).toMatchObject({ status: 'scheduled', locked: false });
    expect(detail.markets.map((x: { key: string }) => x.key)).toEqual(['1x2', 'over_under_2_5']);
    expect(detail.markets[0].selections[0].locked).toBeUndefined();
    expect((await req('GET', '/api/v1/matches/999999')).statusCode).toBe(404);
  });
});

describe('settlement', () => {
  it('pays winning tickets into the wallet', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 10);
    expect(await finish(m.eventId, 2, 1)).toEqual({ selections: 1, tickets: 1, postponedVoids: 0 });
    const t = (await req('GET', '/api/v1/tickets', { token: p.token })).json().data[0];
    // $10 × 2.00 = $20, all of it paid to the customer
    expect(t).toMatchObject({ status: 'won', grossPayoutCents: 2000, commissionCents: null, payoutCents: 2000 });
    expect(await wallet.balanceCents(p.id)).toBe(2000);
    // Running settlement again changes nothing.
    expect(await betting.settlePending()).toEqual({ selections: 0, tickets: 0, postponedVoids: 0 });
    expect(await wallet.balanceCents(p.id)).toBe(2000);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('settles half-time markets from the half-time score, waiting for it if needed', async () => {
    const p = await player('+263771100001');
    const m = await match();
    const [hm] = await handle.db.insert(markets).values({ eventId: m.eventId, key: '1h_1x2', name: '1st half result' }).returning();
    const [ht1] = await handle.db.insert(selections).values({ marketId: hm!.id, label: '1', name: 'Home', odds: '3.000', sortOrder: 0 }).returning();
    await deposit(p.id, 10);
    expect((await place(p.token, [{ selectionId: ht1!.id, odds: 3 }], 5)).statusCode).toBe(201);
    // Full-time score in, half-time score missing: the ticket waits.
    expect(await finish(m.eventId, 2, 1)).toEqual({ selections: 0, tickets: 0, postponedVoids: 0 });
    await handle.sql`update events set halftime_home_score = 0, halftime_away_score = 0 where id = ${m.eventId}`;
    expect(await betting.settlePending()).toEqual({ selections: 1, tickets: 1, postponedVoids: 0 });
    const t = (await req('GET', '/api/v1/tickets', { token: p.token })).json().data[0];
    expect(t.status).toBe('lost'); // 0-0 at half-time
  });

  it('loses an accumulator as soon as one leg loses', async () => {
    const p = await player('+263771100001');
    const [a, b] = [await match('A'), await match('B')];
    await deposit(p.id, 10);
    await place(p.token, [{ selectionId: a.home.id, odds: 2 }, { selectionId: b.over.id, odds: 1.8 }], 10);
    await finish(a.eventId, 0, 1);
    expect((await req('GET', '/api/v1/tickets', { token: p.token })).json().data[0]).toMatchObject({ status: 'lost', payoutCents: 0 });
    expect(await wallet.balanceCents(p.id)).toBe(0);
  });

  it('refunds when a match is cancelled', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 10);
    await handle.sql`update events set status = 'cancelled' where id = ${m.eventId}`;
    await betting.settlePending();
    expect((await req('GET', '/api/v1/tickets', { token: p.token })).json().data[0]).toMatchObject({ status: 'void', payoutCents: 1000 });
    expect(await wallet.balanceCents(p.id)).toBe(1000);
  });

  it('waits when a match is finished but the final score is missing', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 10);
    await handle.sql`update events set status = 'finished' where id = ${m.eventId}`;
    expect(await betting.settlePending()).toEqual({ selections: 0, tickets: 0, postponedVoids: 0 });
  });

  it('staff can void an open ticket: stake refunded and audited', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 10)).json();
    const res = await req('POST', `/api/admin/tickets/${t.id}/void`, { token: adminToken, body: { reason: 'Wrong odds published' } });
    expect(res.json()).toMatchObject({ status: 'void', payoutCents: 1000, voidReason: 'Wrong odds published' });
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    expect((await req('POST', `/api/admin/tickets/${t.id}/void`, { token: adminToken, body: { reason: 'again' } })).statusCode).toBe(409);
  });

  it('players only see their own tickets', async () => {
    const a = await player('+263771100001');
    const b = await player('+263771100002');
    const m = await match();
    await deposit(a.id, 10);
    const t = (await place(a.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json();
    expect((await req('GET', `/api/v1/tickets/${t.id}`, { token: b.token })).statusCode).toBe(404);
  });
});

describe('no company commission: winners get the full stake × odds', () => {
  it('pays the full amount once, with no deduction in the ledger', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 10)).json();
    await finish(m.eventId, 1, 0);
    await betting.settlePending();
    await betting.settleTicket(t.id); // running settlement again must not pay again
    expect(await wallet.balanceCents(p.id)).toBe(2000);
    const history = (await req('GET', `/api/admin/players/${p.id}/wallet`, { token: adminToken })).json().history.data;
    expect(history.filter((e: { kind: string }) => e.kind === 'commission')).toHaveLength(0);
    expect(history[0]).toMatchObject({ kind: 'payout', amountCents: 2000 });
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('the old company commission report is gone', async () => {
    expect((await req('GET', '/api/admin/house-commission?period=today', { token: adminToken })).statusCode).toBe(404);
  });

  it('the betting limits no longer mention a commission', async () => {
    expect((await req('GET', '/api/v1/betting/limits')).json()).not.toHaveProperty('houseCommissionBp');
  });
});

describe('postponed matches: void after 2 hours', () => {
  const postpone = (eventId: number, hoursAgo: number) =>
    handle.sql`update events set status = 'postponed' where id = ${eventId}`.then(
      () => handle.sql`update ticket_selections set event_starts_at = now() - (${hoursAgo} || ' hours')::interval where event_id = ${eventId}`,
    );

  it('waits 2 hours, then voids a single and refunds the stake', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 10);
    await postpone(m.eventId, 1.5);
    expect((await betting.settlePending()).postponedVoids).toBe(0); // still within 2 hours
    await postpone(m.eventId, 2.1);
    expect((await betting.settlePending()).postponedVoids).toBe(1);
    const t = (await req('GET', '/api/v1/tickets', { token: p.token })).json().data[0];
    expect(t).toMatchObject({ status: 'void', payoutCents: 1000 });
    expect(t.selections[0]).toMatchObject({ result: 'void', voidReason: 'Match not started within 2 hours (postponed)' });
    expect(await wallet.balanceCents(p.id)).toBe(1000);
  });

  it('removes the leg, recalculates the rest, and takes 40% off the winnings (postponement rule)', async () => {
    const p = await player('+263771100001');
    const [a, b] = [await match('A'), await match('B')];
    await deposit(p.id, 10);
    const t0 = (await place(p.token, [{ selectionId: a.home.id, odds: 2 }, { selectionId: b.over.id, odds: 1.8 }], 5)).json();
    expect(t0).toMatchObject({ totalOdds: 3.6, potentialPayoutCents: 1800 });
    await postpone(a.eventId, 3);
    await betting.settlePending();
    // Only the 1.80 leg is left: $5 × 1.80 = $9, less 40% = $5.40 (shown straight away as the potential return)
    const t1 = (await req('GET', `/api/v1/tickets/${t0.id}`, { token: p.token })).json();
    expect(t1).toMatchObject({ status: 'open', totalOdds: 1.8, potentialGrossCents: 900, potentialPayoutCents: 540 });
    await finish(b.eventId, 2, 1); // over 2.5 wins
    const t2 = (await req('GET', `/api/v1/tickets/${t0.id}`, { token: p.token })).json();
    expect(t2).toMatchObject({ status: 'won', grossPayoutCents: 900, payoutCents: 540, postponedDeductionCents: 360 });
    expect(await wallet.balanceCents(p.id)).toBe(500 + 540);
  });

  it('a cancelled match does not bring the postponement deduction; staff can change the percentage', async () => {
    const p = await player('+263771100001');
    const [a, b] = [await match('A'), await match('B')];
    await deposit(p.id, 10);
    const t0 = (await place(p.token, [{ selectionId: a.home.id, odds: 2 }, { selectionId: b.over.id, odds: 1.8 }], 5)).json();
    await handle.sql`update events set status = 'cancelled' where id = ${a.eventId}`;
    await betting.settlePending();
    await finish(b.eventId, 2, 1);
    const t = (await req('GET', `/api/v1/tickets/${t0.id}`, { token: p.token })).json();
    expect(t).toMatchObject({ status: 'won', payoutCents: 900, postponedDeductionCents: null });
    // The percentage is a setting.
    const r = await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { postponedDeductionPercent: 25 } });
    expect(r.statusCode).toBe(200);
    expect((await req('GET', '/api/admin/settings', { token: adminToken })).json().betting.postponedDeductionBp).toBe(2500);
  });

  it('the countdown runs from the kick-off time when the bet was placed, even if the match is rescheduled', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 10);
    await postpone(m.eventId, 2.5);
    await handle.sql`update events set starts_at = now() + interval '3 days' where id = ${m.eventId}`; // new date announced
    expect((await betting.settlePending()).postponedVoids).toBe(1);
  });

  it('matches that are live or finished are never voided by the countdown', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 10);
    await handle.sql`update events set status = 'live' where id = ${m.eventId}`;
    await handle.sql`update ticket_selections set event_starts_at = now() - interval '3 hours'`;
    expect((await betting.settlePending()).postponedVoids).toBe(0);
  });
});

describe('agents get paid from real deposits and tickets', () => {
  it('first deposit 25% (max $3), each ticket 30% of stake (max $3), voids reversed; dashboard counts tickets', async () => {
    const agentPlayer = await player('+263771100009');
    const agent = (await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771100009', displayName: 'Agent' } })).json();
    const c = await player('+263771100001', agent.code);
    const m = await match();

    await deposit(c.id, 8); // first deposit → 25% = $2.00
    await deposit(c.id, 100); // later deposit → nothing
    await place(c.token, [{ selectionId: m.home.id, odds: 2 }], 5); // 30% = $1.50
    const big = (await place(c.token, [{ selectionId: m.away.id, odds: 4 }], 50)).json(); // 30% = $15 → capped $3
    await req('POST', `/api/admin/tickets/${big.id}/void`, { token: adminToken, body: { reason: 'test void' } }); // reversed
    await finish(m.eventId, 1, 0);

    const stats = (await req('GET', '/api/v1/agent/stats?period=today', { token: agentPlayer.token })).json();
    expect(stats.deposited.value).toBe(10800);
    expect(stats.commissionFirstDeposit.value).toBe(200);
    expect(stats.commissionTickets.value).toBe(150);
    expect(stats.commission.value).toBe(350);
    expect(stats.ticketsPlayed.value).toBe(2);
    expect(stats.ticketsWon.value).toBe(1);

    const customers = (await req('GET', '/api/v1/agent/customers?period=all_time', { token: agentPlayer.token })).json();
    expect(customers.data[0]).toMatchObject({ deposited: 10800, ticketsPlayed: 2, ticketsWon: 1 });
    const tix = (await req('GET', `/api/v1/agent/customers/${c.id}/tickets`, { token: agentPlayer.token })).json();
    expect(tix.total).toBe(2);
    expect(tix.data[0]).not.toHaveProperty('userId');
  });
});

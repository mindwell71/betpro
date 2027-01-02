import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, eq, events, freeSpins, markets, runMigrations, selections, sports, teams, users, type DbHandle } from '@betpro/db';
import { normalizePhone } from '@betpro/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { SettingsService } from '../src/settings/settings.module';
import { BettingService } from '../src/betting/betting.service';
import { BonusService } from '../src/wallet/bonus.service';
import { PromotionsService } from '../src/promotions/promotions.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let betting: BettingService;
let settingsSvc: SettingsService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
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
  settingsSvc = app.get(SettingsService);
  wallet = app.get(WalletService);
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate app_secrets, bonus_grants, free_spins, payments, withdrawals, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents,
    phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
  await settingsSvc.refresh();
});



const setOdds = (selectionId: number, odds: string) => handle.sql`update selections set odds = ${odds} where id = ${selectionId}`;
const balance = (id: number) => wallet.balanceCents(id);
const ticket = async (token: string, id: number) => (await req('GET', `/api/v1/tickets/${id}`, { token })).json();

/** Three matches; the home win priced at each of `odds`. */
async function matches(odds: [number, number, number]) {
  const ms = [await match('A'), await match('B'), await match('C')];
  for (let i = 0; i < 3; i++) await setOdds(ms[i]!.home.id, odds[i]!.toFixed(3));
  return ms;
}


/** Bonus money as a promotion credits it (staff can no longer give a bonus to a chosen player). */
async function giveBonus(phone: string, amountUsd: number, extra: { expiryDays?: number } = {}) {
  const [u] = await handle.db.select({ id: users.id }).from(users).where(eq(users.phone, normalizePhone(phone, 'ZW')!.e164));
  const given = await handle.db.transaction((tx) =>
    app.get(BonusService).credit(tx, { userId: u!.id, amountCents: Math.round(amountUsd * 100), source: 'Promotion: loyalty reward', reference: `test:${rid()}`, expiresAt: new Date(Date.now() + (extra.expiryDays ?? 7) * 86_400_000) }),
  );
  return { given, bonusBalanceCents: await wallet.bonusBalanceCents(u!.id) };
}
const overview = async (token: string) => (await req('GET', '/api/v1/bonuses', { token })).json();
const placeBonus = (token: string, legs: { selectionId: number; odds: number }[], stake: number) =>
  req('POST', '/api/v1/tickets', { token, body: { selections: legs, stake, clientRequestId: rid(), useBonus: true } });
let bonus: BonusService;
beforeEach(() => {
  bonus = app.get(BonusService);
});

describe('bonus account', () => {
  it('staff cannot give a bonus, free bet or free spins to a chosen player', async () => {
    await player('+263771600009');
    for (const url of ['/api/admin/bonuses', '/api/admin/free-bets', '/api/admin/free-spins']) {
      const r = await req('POST', url, { token: adminToken, body: { phone: '0771600009', amountUsd: 5, spins: 5, note: 'gift', requestId: rid() } });
      expect(r.statusCode, url).toBe(404);
    }
    expect(await wallet.bonusBalanceCents((await player('+263771600008')).id)).toBe(0);
  });

  it('a bonus goes to the bonus account, not the main balance', async () => {
    const p = await player('+263771600001');
    const r = await giveBonus('0771600001', 10);
    expect(r).toMatchObject({ given: true, bonusBalanceCents: 1000 });
    expect(await wallet.balanceCents(p.id)).toBe(0);
    const o = await overview(p.token);
    expect(o).toMatchObject({ balanceCents: 1000, rules: { minSelections: 3, minSelectionOdds: 1.2, minTotalOdds: 3, maxWinCents: 10_000, expiryHours: 6 } });
    expect(o.bonuses[0]).toMatchObject({ amountCents: 1000, remainingCents: 1000, source: 'Promotion: loyalty reward' });
    expect(await bonus.consistent()).toBe(true);
  });

  it('a bonus ticket is paid from the bonus account; a win pays the net winnings to the main balance', async () => {
    const ms = [await match('A'), await match('B'), await match('C')];
    const p = await player('+263771600002');
    await giveBonus('0771600002', 10);
    // 3 selections at 2.00 = total 8.00. Bonus money is staked all at once: $5 of a $10 bonus is refused.
    const part = await placeBonus(p.token, ms.map((m) => ({ selectionId: m.home.id, odds: 2 })), 5);
    expect(part.statusCode).toBe(400);
    expect(part.json()).toMatchObject({ reason: 'bonus_all_at_once', requiredStakeCents: 1000 });
    expect(part.json().message).toBe('Bonus money must be staked all at once. Set your stake to $10.00 (your whole bonus).');
    const t = await placeBonus(p.token, ms.map((m) => ({ selectionId: m.home.id, odds: 2 })), 10);
    expect(t.statusCode).toBe(201);
    // Stake not returned: all of the net winnings, 80 − 10 = $70.00
    expect(t.json()).toMatchObject({ bonusStake: true, potentialPayoutCents: 7000 });
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    expect(await wallet.balanceCents(p.id)).toBe(0);
    for (const m of ms) await finish(m.eventId, 1, 0);
    const done = (await req('GET', `/api/v1/tickets/${t.json().id}`, { token: p.token })).json();
    expect(done).toMatchObject({ status: 'won', payoutCents: 7000 });
    expect(await wallet.balanceCents(p.id)).toBe(7000); // real money, can be withdrawn
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    // No cash out, no agent commission on bonus tickets.
    expect(await wallet.ledgerIsBalanced()).toBe(true);
    expect(await bonus.consistent()).toBe(true);
  });

  it('a bonus below the minimum stake is staked in full on its own; the deposit is never used to top it up', async () => {
    const ms = [await match('A'), await match('B'), await match('C')];
    const p = await player('+263771600007');
    await deposit(p.id, 10);
    await giveBonus('0771600007', 0.3); // below the $0.50 minimum stake
    const legs = ms.map((m) => ({ selectionId: m.home.id, odds: 2 }));
    // Bonus is optional: a normal ticket with own money is fine while the bonus is unused.
    expect((await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: legs, stake: 0.5, clientRequestId: rid() } })).json()).toMatchObject({ bonusStake: false });
    expect(await wallet.bonusBalanceCents(p.id)).toBe(30);
    // Chosen, the bonus is staked whole: $0.20 of it is refused; all $0.30 is accepted although under the minimum stake.
    expect((await placeBonus(p.token, legs, 0.2)).json()).toMatchObject({ reason: 'bonus_all_at_once', requiredStakeCents: 30 });
    const t = await placeBonus(p.token, legs, 0.3);
    expect(t.statusCode).toBe(201);
    expect(t.json()).toMatchObject({ bonusStake: true, stakeCents: 30 });
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    expect(await wallet.balanceCents(p.id)).toBe(950); // only the $0.50 own-money ticket came from the deposit
    // Bonus used up: normal tickets follow the minimum stake again.
    const low = await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: legs, stake: 0.3, clientRequestId: rid() } });
    expect(low.json()).toMatchObject({ reason: 'stake_too_low' });
    expect((await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: legs, stake: 0.5, clientRequestId: rid() } })).statusCode).toBe(201);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('the maximum win caps a bonus ticket', async () => {
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { bonusMaxWinUsd: 10 } });
    await settingsSvc.refresh();
    const ms = [await match('A'), await match('B'), await match('C')];
    const p = await player('+263771600003');
    await giveBonus('0771600003', 10);
    const t = (await placeBonus(p.token, ms.map((m) => ({ selectionId: m.home.id, odds: 2 })), 10)).json();
    expect(t.potentialPayoutCents).toBe(1000);
    for (const m of ms) await finish(m.eventId, 2, 1);
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    const done = (await req('GET', `/api/v1/tickets/${t.id}`, { token: p.token })).json();
    expect(done).toMatchObject({ payoutCents: 1000, commissionCents: null });
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('refuses tickets that break the bonus rules or need more bonus than there is', async () => {
    const ms = [await match('A'), await match('B'), await match('C')];
    const p = await player('+263771600004');
    await giveBonus('0771600004', 3);
    const two = await placeBonus(p.token, ms.slice(0, 2).map((m) => ({ selectionId: m.home.id, odds: 2 })), 3);
    expect(two.json()).toMatchObject({ reason: 'bonus_rules', message: 'A bonus ticket needs at least 3 selections' });
    await handle.sql`update selections set odds = '1.100' where id = ${ms[0]!.home.id}`;
    const low = await placeBonus(p.token, [{ selectionId: ms[0]!.home.id, odds: 1.1 }, { selectionId: ms[1]!.home.id, odds: 2 }, { selectionId: ms[2]!.home.id, odds: 2 }], 3);
    expect(low.json().message).toBe('Every selection on a bonus ticket needs odds of at least 1.20');
    const tooMuch = await placeBonus(p.token, [{ selectionId: ms[0]!.draw.id, odds: 3 }, { selectionId: ms[1]!.home.id, odds: 2 }, { selectionId: ms[2]!.home.id, odds: 2 }], 5);
    expect(tooMuch.json()).toMatchObject({ reason: 'bonus_all_at_once', requiredStakeCents: 300 });
    expect(await wallet.bonusBalanceCents(p.id)).toBe(300); // nothing taken
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { bonusBettingEnabled: false } });
    await settingsSvc.refresh();
    expect((await placeBonus(p.token, [{ selectionId: ms[0]!.draw.id, odds: 3 }, { selectionId: ms[1]!.home.id, odds: 2 }, { selectionId: ms[2]!.home.id, odds: 2 }], 1)).json().reason).toBe('bonus_disabled');
  });

  it('admin sets the most selections and the minimum total odds on a bonus ticket', async () => {
    const ms = [await match('A'), await match('B'), await match('C'), await match('D')];
    const p = await player('+263771600014');
    await giveBonus('0771600014', 3);
    const legs = (n: number) => ms.slice(0, n).map((m) => ({ selectionId: m.home.id, odds: 2 }));

    const bad = await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { bonusMinSelections: 3, bonusMaxSelections: 2 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toBe('Bonus tickets: the minimum selections must not be above the maximum');

    expect((await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { bonusMaxSelections: 3, bonusMinTotalOdds: 10 } })).statusCode).toBe(200);
    await settingsSvc.refresh();
    expect((await req('GET', '/api/v1/betting/limits', { token: p.token })).json().bonus).toMatchObject({ minSelections: 3, maxSelections: 3, minTotalOdds: 10 });
    const four = await placeBonus(p.token, legs(4), 3);
    expect(four.json()).toMatchObject({ reason: 'bonus_rules', message: 'A bonus ticket can have at most 3 selections' });
    const lowTotal = await placeBonus(p.token, legs(3), 3); // 2 × 2 × 2 = 8 < 10
    expect(lowTotal.json()).toMatchObject({ reason: 'bonus_rules', message: 'A bonus ticket needs total odds of at least 10.00' });
    expect(await wallet.bonusBalanceCents(p.id)).toBe(300);

    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { bonusMinTotalOdds: 8 } });
    await settingsSvc.refresh();
    expect((await placeBonus(p.token, legs(3), 3)).statusCode).toBe(201);
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { reset: ['bonusMaxSelections', 'bonusMinTotalOddsMilli'] } });
    await settingsSvc.refresh();
  });

  it('a void bonus ticket gives the bonus back; no cash out on bonus tickets', async () => {
    const ms = [await match('A'), await match('B'), await match('C')];
    const p = await player('+263771600005');
    await giveBonus('0771600005', 4);
    const t = (await placeBonus(p.token, ms.map((m) => ({ selectionId: m.home.id, odds: 2 })), 4)).json();
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    expect((await req('GET', `/api/v1/tickets/${t.id}/cashout`, { token: p.token })).json()).toEqual({ available: false, reason: 'Cash out is not available on bonus tickets' });
    await req('POST', `/api/admin/tickets/${t.id}/void`, { token: adminToken, body: { reason: 'Palpable error' } });
    expect(await wallet.bonusBalanceCents(p.id)).toBe(400);
    expect(await wallet.balanceCents(p.id)).toBe(0);
    const [n] = await handle.sql`select body from notifications where user_id = ${p.id} and kind = 'ticket_void'`;
    expect(n!.body).toBe('Your bonus stake of $4.00 is back in your bonus account.');
    expect(await bonus.consistent()).toBe(true);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('spends the bonus that expires first; what is left of an expired bonus is removed', async () => {
    const ms = [await match('A'), await match('B'), await match('C')];
    const p = await player('+263771600006');
    await giveBonus('0771600006', 5, { expiryDays: 30 });
    await giveBonus('0771600006', 3, { expiryDays: 2 });
    void ms;
    // Spending $4 takes the 2-day $3 first, then $1 (tickets always stake the whole bonus; the order still matters).
    await handle.db.transaction((tx) => bonus.spend(tx, p.id, 400, 900_000_000 + Math.floor(Math.random() * 1000)));
    const o = await overview(p.token);
    expect(o.bonuses.map((g: { remainingCents: number }) => g.remainingCents)).toEqual([400]);
    await handle.sql`update bonus_grants set expires_at = now() - interval '1 minute' where user_id = ${p.id} and status = 'active'`;
    expect(await bonus.expire()).toMatchObject({ bonuses: 1 });
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    expect((await overview(p.token)).bonuses).toEqual([]);
    expect(await bonus.consistent()).toBe(true);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });
});

describe('bonus tickets earn nothing for agents or promotions', () => {
  it('a referred customer playing bonus money earns the agent no commission (cash tickets still do)', async () => {
    await player('+263771650001');
    const agent = (await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771650001', displayName: 'Agent' } })).json();
    const c = await player('+263771650002', agent.code);
    await giveBonus('+263771650002', 10);
    await deposit(c.id, 10);
    const ms = [await match('A'), await match('B'), await match('C')];
    const legs = ms.map((m) => ({ selectionId: m.home.id, odds: 2 }));
    expect((await placeBonus(c.token, legs, 10)).statusCode).toBe(201);
    const afterBonus = await handle.sql`select kind, amount_cents from agent_commissions where agent_id = ${agent.id} and kind <> 'first_deposit'`;
    expect(afterBonus).toEqual([]); // nothing from the bonus ticket
    const cash = await req('POST', '/api/v1/tickets', { token: c.token, body: { selections: legs, stake: 5, clientRequestId: rid() } });
    expect(cash.statusCode).toBe(201);
    const afterCash = await handle.sql`select amount_cents from agent_commissions where agent_id = ${agent.id} and kind <> 'first_deposit'`;
    expect(afterCash).toHaveLength(1); // the cash ticket earns as usual
  });

  it('losing bonus money does not earn cashback', async () => {
    await req('POST', '/api/admin/promotions', { token: adminToken, body: { type: 'cashback', name: 'Weekly cashback', active: true, rules: { reward: 'cash', period: 'weekly', percentBp: 1000, minLossCents: 100, maxCashbackCents: 5000 } } });
    const p = await player('+263771650003');
    await giveBonus('+263771650003', 10);
    const ms = [await match('A'), await match('B'), await match('C')];
    await placeBonus(p.token, ms.map((m) => ({ selectionId: m.home.id, odds: 2 })), 10);
    for (const m of ms) await finish(m.eventId, 0, 1); // lost
    await handle.sql`update tickets set placed_at = date_trunc('week', now() at time zone 'Africa/Harare') at time zone 'Africa/Harare' - interval '5 days'`;
    expect((await app.get(PromotionsService).runScheduled()).cashback).toBe(0);
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
  });
});

describe('deposit bonus: no wagering', () => {
  const depositPromo = () =>
    req('POST', '/api/admin/promotions', { token: adminToken, body: { type: 'deposit', name: 'Welcome 100%', active: true, rules: { reward: 'cash', firstDepositOnly: true, percentBp: 10000, maxBonusCents: 1000 } } });
  const three = async () => {
    const ms = [await match('A'), await match('B'), await match('C')];
    return { ms, legs: ms.map((m) => ({ selectionId: m.home.id, odds: 2 })) };
  };
  const finishAll = async (ms: { eventId: number }[], home: number, away: number) => {
    for (const m of ms) await finish(m.eventId, home, away);
  };
  const cash = (token: string, legs: { selectionId: number; odds: number }[], stake: number) =>
    req('POST', '/api/v1/tickets', { token, body: { selections: legs, stake, clientRequestId: rid() } });

  it('a deposit bonus expires 6 hours after it is given if it is not used', async () => {
    await depositPromo();
    const p = await player('+263771600011');
    const before = Date.now();
    await deposit(p.id, 40);
    const [g] = await handle.sql<{ expires_at: Date }[]>`select expires_at from bonus_grants where user_id = ${p.id}`;
    const hours = (new Date(g!.expires_at).getTime() - before) / 3_600_000;
    expect(hours).toBeGreaterThan(5.99);
    expect(hours).toBeLessThan(6.01);
    // Unused after 6 hours: removed by the expiry job.
    await handle.sql`update bonus_grants set expires_at = now() - interval '1 second' where user_id = ${p.id}`;
    await bonus.expire();
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    expect(await wallet.balanceCents(p.id)).toBe(4000); // the deposit is untouched
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('deposit bonus with wagering: winnings stay locked until the player has staked 2× the bonus, then move to the main balance', async () => {
    const promo = await req('POST', '/api/admin/promotions', { token: adminToken, body: { type: 'deposit', name: 'Welcome 2x', active: true, rules: { reward: 'cash', firstDepositOnly: true, percentBp: 10000, maxBonusCents: 1000, wagering: 2 } } });
    expect(promo.statusCode, promo.body).toBe(201);
    const p = await player('+263771660021');
    await deposit(p.id, 40); // bonus $10, must stake $20
    const [g] = await handle.sql`select wagering_required_cents from bonus_grants where user_id = ${p.id} and parent_grant_id is null`;
    expect(Number(g!.wagering_required_cents)).toBe(2000);
    // The bonus ticket wins $70: locked in the bonus account, not in the main balance.
    const t1 = await three();
    expect((await placeBonus(p.token, t1.legs, 10)).statusCode).toBe(201);
    await finishAll(t1.ms, 1, 0);
    expect(await wallet.balanceCents(p.id)).toBe(4000);
    expect(await wallet.bonusBalanceCents(p.id)).toBe(7000);
    expect((await overview(p.token)).wagering[0]).toMatchObject({ requiredCents: 2000 });
    // $20 of real-money sportsbook tickets (that meet the bonus ticket rules) complete the wagering.
    const t2 = await three();
    expect((await cash(p.token, t2.legs, 20)).statusCode).toBe(201);
    await finishAll(t2.ms, 0, 1); // lost: stake still counts
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    expect(await wallet.balanceCents(p.id)).toBe(4000 - 2000 + 7000); // winnings released
    expect(await wallet.ledgerIsBalanced()).toBe(true);
    await req('PATCH', `/api/admin/promotions/${promo.json().id}`, { token: adminToken, body: { active: false } });
  });

  it('no wagering: deposit bonus ticket winnings go straight to the main balance and can be withdrawn', async () => {
    await depositPromo();
    const p = await player('+263771660001');
    await deposit(p.id, 40); // bonus $10
    expect(await wallet.bonusBalanceCents(p.id)).toBe(1000);
    expect((await overview(p.token)).wagering).toEqual([]);
    // The whole $10 bonus at 8.00 wins $70.00 (stake not returned), paid to the main balance at once.
    const t1 = await three();
    expect((await placeBonus(p.token, t1.legs, 10)).statusCode).toBe(201);
    await finishAll(t1.ms, 1, 0);
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    expect(await wallet.balanceCents(p.id)).toBe(4000 + 7000);
    const [won] = await handle.sql`select body from notifications where user_id = ${p.id} and kind = 'ticket_won'`;
    expect(won!.body).toBe('$70.00 has been added to your balance.');
    // More than 10 hours after the bonus: its ticket winnings stay withdrawable.
    await handle.sql`update bonus_grants set created_at = now() - interval '11 hours' where user_id = ${p.id}`;
    const w = await req('POST', '/api/v1/payments/withdrawals', { token: p.token, body: { fullName: 'Test Player', ecocash: '0771234567', amountUsd: 110, clientRequestId: rid(), acceptTerms: true } });
    expect(w.statusCode).toBe(201);
    expect(await wallet.balanceCents(p.id)).toBe(0);
    // Own-money tickets are unaffected.
    expect(await bonus.consistent()).toBe(true);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('winnings locked under the old wagering rules are moved to the main balance; unused bonus stays bonus', async () => {
    const p = await player('+263771660002');
    await deposit(p.id, 40);
    // An old-style grant: $10 bonus with $30 wagering and $70 locked winnings.
    await giveBonus('+263771660002', 10);
    const [g] = await handle.sql<{ id: number }[]>`select id from bonus_grants where user_id = ${p.id}`;
    // A bonus given under the old rules (before wagering came back on 2 January 2027).
    await handle.sql`update bonus_grants set wagering_required_cents = 3000, created_at = '2026-12-30' where id = ${g!.id}`;
    const t1 = await three();
    await placeBonus(p.token, t1.legs, 10);
    await finishAll(t1.ms, 1, 0); // settled while the old wagering was open: $70 locked
    expect(await wallet.bonusBalanceCents(p.id)).toBe(7000);
    await giveBonus('+263771660002', 2); // a separate unused bonus
    await bonus.expire(); // the job closes old wagering
    expect(await wallet.balanceCents(p.id)).toBe(4000 + 7000);
    expect(await wallet.bonusBalanceCents(p.id)).toBe(200);
    expect((await overview(p.token)).wagering).toEqual([]);
    await bonus.expire(); // never twice
    expect(await wallet.balanceCents(p.id)).toBe(11000);
    expect(await bonus.consistent()).toBe(true);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('bonuses without wagering (e.g. claimed offers) still pay bonus ticket winnings to the main balance', async () => {
    const p = await player('+263771660003');
    await giveBonus('+263771660003', 5);
    const t = await three();
    await placeBonus(p.token, t.legs, 5);
    await finishAll(t.ms, 1, 0);
    expect(await wallet.balanceCents(p.id)).toBe(3500);
    await handle.sql`update bonus_grants set created_at = now() - interval '11 hours' where user_id = ${p.id}`;
    expect((await req('POST', '/api/v1/payments/withdrawals', { token: p.token, body: { fullName: 'Test Player', ecocash: '0771234567', amountUsd: 5, clientRequestId: rid() } })).statusCode).toBe(201);
  });
});

describe('free spins (Aviator)', () => {
  it('players see free spins waiting for the game; unused ones can be cancelled and they expire', async () => {
    const p = await player('+263771700001');
    const add = async (spins: number, spinValueCents: number, days: number) =>
      (await handle.db.insert(freeSpins).values({ userId: p.id, spins, spinValueCents, maxWinCents: 5000, expiresAt: new Date(Date.now() + days * 86_400_000), source: 'Promotion: weekend spins', requestId: rid() }).returning())[0]!;
    await add(10, 10, 7);
    const custom = await add(5, 50, 1);
    const o = await overview(p.token);
    expect(o.casinoConnected).toBe(false);
    expect(o.freeSpins.map((f: { spins: number; status: string }) => [f.spins, f.status])).toEqual(expect.arrayContaining([[10, 'available'], [5, 'available']]));
    expect((await req('POST', `/api/admin/free-spins/${custom.id}/cancel`, { token: adminToken })).statusCode).toBe(200);
    expect((await req('POST', `/api/admin/free-spins/${custom.id}/cancel`, { token: adminToken })).json().reason).toBe('not_available');

    await handle.sql`update free_spins set expires_at = now() - interval '1 minute' where status = 'available'`;
    expect(await bonus.expire()).toMatchObject({ freeSpins: 1 });
    expect((await overview(p.token)).freeSpins.map((f: { status: string }) => f.status).sort()).toEqual(['cancelled', 'expired']);
  });
});

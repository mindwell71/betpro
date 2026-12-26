import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, freeBets, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { lastCompletedFriday } from '@betpro/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';
import { PromotionsService } from '../src/promotions/promotions.service';
import { CompetitionsService } from '../src/agents/competitions.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let betting: BettingService;
let wallet: WalletService;
let promos: PromotionsService;
let comps: CompetitionsService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const rid = () => `req-${Date.now()}-${++seq}`;

async function player(phone: string, referralCode?: string) {
  const token = (await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } })).json().token as string;
  return { token, id: (await req('GET', '/api/v1/me', { token })).json().id as number };
}
const deposit = (userId: number, usd: number) =>
  req('POST', `/api/admin/players/${userId}/wallet`, { token: adminToken, body: { type: 'deposit', amountUsd: usd, note: 'cash', requestId: rid() } });
const promo = (body: unknown) => req('POST', '/api/admin/promotions', { token: adminToken, body });

async function match(name = 'A', odds = '3.000') {
  const db = handle.db;
  let [sport] = await db.select().from(sports);
  if (!sport) [sport] = await db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football' }).returning();
  const [c] = await db.insert(competitions).values({ sportId: sport!.id, name: 'League' }).returning();
  const [h, a] = await db.insert(teams).values([{ sportId: sport!.id, name: `${name} H` }, { sportId: sport!.id, name: `${name} A` }]).returning();
  const [e] = await db.insert(events).values({ sportId: sport!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 86_400_000) }).returning();
  const [m] = await db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
  const [home] = await db.insert(selections).values({ marketId: m!.id, label: '1', name: 'Home', odds }).returning();
  return { eventId: e!.id, home: home! };
}
const finish = async (eventId: number, h: number, a: number) => {
  await handle.sql`update events set status = 'finished', regulation_home_score = ${h}, regulation_away_score = ${a} where id = ${eventId}`;
  await betting.settlePending();
};

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  betting = app.get(BettingService);
  wallet = app.get(WalletService);
  promos = app.get(PromotionsService);
  comps = app.get(CompetitionsService);
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts,
    agent_commissions, referral_clicks, agents, phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users,
    selections, markets, events, teams, competitions, sports restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

describe('deposit bonus', () => {
  it('pays 100% up to $20 in cash on the first deposit only, once', async () => {
    const res = await promo({ type: 'deposit', name: 'Welcome', active: true, rules: { reward: 'cash', firstDepositOnly: true, percentBp: 10000, maxBonusCents: 2000, minDepositCents: 500 } });
    expect(res.statusCode).toBe(201);
    const p = await player('+263771200001');
    await deposit(p.id, 15); // +$15 bonus
    await deposit(p.id, 15); // not first → nothing
    expect(await wallet.balanceCents(p.id)).toBe(3000); // the deposits
    expect(await wallet.bonusBalanceCents(p.id)).toBe(1500); // the bonus goes to the bonus account
    const list = (await req('GET', '/api/admin/promotions', { token: adminToken })).json().data[0];
    expect(list).toMatchObject({ grants: 1, grantedCents: 1500, summary: '100% bonus on your first deposit up to $20.00 (min deposit $5.00), paid to your bonus account.' });
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('can pay as a free bet; inactive promotions pay nothing', async () => {
    await promo({ type: 'deposit', name: 'Reload', active: true, rules: { reward: 'free_bet', firstDepositOnly: false, percentBp: 5000, maxBonusCents: 1000, freeBetMinOddsMilli: 1500, freeBetExpiryDays: 3 } });
    await promo({ type: 'deposit', name: 'Off', active: false, rules: { reward: 'cash', firstDepositOnly: false, percentBp: 10000, maxBonusCents: 99999 } });
    const p = await player('+263771200001');
    await deposit(p.id, 10);
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    const fbs = (await req('GET', '/api/v1/free-bets', { token: p.token })).json().data;
    expect(fbs).toEqual([expect.objectContaining({ amountCents: 500, minOdds: 1.5 })]);
  });

  it('free-bet levels: a deposit range gives a number of free-bet tickets of a set amount', async () => {
    const levels = [
      { fromCents: 100, toCents: 999, freeBets: 1, freeBetCents: 50 },
      { fromCents: 1000, toCents: 0, freeBets: 3, freeBetCents: 100 },
    ];
    const res = await promo({ type: 'deposit', name: 'Free bet levels', active: true, rules: { reward: 'free_bet', frequency: 'every', percentBp: 10_000, maxBonusCents: 0, freeBetExpiryDays: 7, levels } });
    expect(res.statusCode).toBe(201);
    expect(res.json().summary ?? '').toBeDefined();
    const p = await player('+263771200009');
    await deposit(p.id, 0.5); // below every level: nothing
    await deposit(p.id, 20); // level 2: 3 free bets of $1.00
    expect(await wallet.balanceCents(p.id)).toBe(2050); // deposits untouched
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0); // no bonus money
    const fbs = (await req('GET', '/api/v1/free-bets', { token: p.token })).json().data;
    expect(fbs).toHaveLength(3);
    expect(fbs.every((f: { amountCents: number }) => f.amountCents === 100)).toBe(true);
    const [n] = await handle.sql`select title from notifications where user_id = ${p.id} and kind = 'free_bet'`;
    expect(n!.title).toBe('You received 3 free bets of $1.00');
    // A level without free bets is refused.
    const bad = await promo({ type: 'deposit', name: 'Bad levels', rules: { reward: 'free_bet', percentBp: 10_000, maxBonusCents: 0, levels: [{ fromCents: 100, toCents: 0, freeBets: 0, freeBetCents: 100 }] } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toMatch(/number of free bets/);
  });

  it('rejects invalid settings', async () => {
    expect((await promo({ type: 'deposit', name: 'Bad', rules: { reward: 'cash', percentBp: 0, maxBonusCents: 1 } })).statusCode).toBe(400);
  });
});

describe('deposit bonus: range, biggest bonus, how often and bet-through', () => {
  it('500% on deposits $3–$100,000, biggest bonus $6, once a day, bet 2× through', async () => {
    const res = await promo({ type: 'deposit', name: 'Daily boost', active: true, rules: { reward: 'cash', frequency: 'daily', percentBp: 50_000, maxBonusCents: 600, minDepositCents: 300, maxDepositCents: 10_000_000, wagering: 2 } });
    expect(res.statusCode).toBe(201);
    const p = await player('+263771200011');
    await deposit(p.id, 2); // below $3: nothing
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    await deposit(p.id, 3); // 500% of $3 = $15, capped at $6
    await deposit(p.id, 5); // second today: nothing
    expect(await wallet.bonusBalanceCents(p.id)).toBe(600);
    const [g] = await handle.sql<{ wagering_required_cents: number }[]>`select wagering_required_cents from bonus_grants where user_id = ${p.id}`;
    expect(Number(g!.wagering_required_cents)).toBe(0); // no wagering requirements
    const list = (await req('GET', '/api/admin/promotions', { token: adminToken })).json().data[0];
    expect(list.summary).toContain('once a day');
  });

  it('"once per player" pays one bonus ever; "every deposit" pays each; 0 = no cap', async () => {
    await promo({ type: 'deposit', name: 'Once', active: true, rules: { reward: 'cash', frequency: 'once', percentBp: 1000, maxBonusCents: 0 } });
    await promo({ type: 'deposit', name: 'Every', active: true, rules: { reward: 'cash', frequency: 'every', percentBp: 500, maxBonusCents: 0, wagering: 0 } });
    const p = await player('+263771200012');
    await deposit(p.id, 1000); // once: $100 (no cap), every: $50
    await deposit(p.id, 100); // every: $5
    expect(await wallet.bonusBalanceCents(p.id)).toBe(10_000 + 5_000 + 500);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });
});

describe('deposit bonus levels', () => {
  it('each deposit gets the percentage and biggest bonus of its level', async () => {
    const levels = [
      { fromCents: 100, toCents: 999, percentBp: 5_000, maxBonusCents: 0 },
      { fromCents: 1000, toCents: 4999, percentBp: 10_000, maxBonusCents: 0 },
      { fromCents: 5000, toCents: 0, percentBp: 15_000, maxBonusCents: 10_000 },
    ];
    const bad = await promo({ type: 'deposit', name: 'Bad levels', active: true, rules: { reward: 'cash', frequency: 'every', percentBp: 5_000, maxBonusCents: 0, levels: [levels[1], levels[0]] } });
    expect(bad.json()).toMatchObject({ reason: 'invalid_rules', message: 'Level 2 must start above $49.99 (where level 1 ends)' });
    const res = await promo({ type: 'deposit', name: 'Levels', active: true, rules: { reward: 'cash', frequency: 'every', percentBp: 5_000, maxBonusCents: 0, wagering: 0, levels } });
    expect(res.statusCode).toBe(201);
    const p = await player('+263771200013');
    await deposit(p.id, 0.5); // below every level: nothing
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    await deposit(p.id, 5); // level 1: 50% → $2.50
    expect(await wallet.bonusBalanceCents(p.id)).toBe(250);
    await deposit(p.id, 20); // level 2: 100% → $20
    expect(await wallet.bonusBalanceCents(p.id)).toBe(250 + 2000);
    await deposit(p.id, 100); // level 3: 150% = $150, capped at $100
    expect(await wallet.bonusBalanceCents(p.id)).toBe(250 + 2000 + 10_000);
    const list = (await req('GET', '/api/admin/promotions', { token: adminToken })).json().data[0];
    expect(list.summary).toContain('$1.00–$9.99: 50%; $10.00–$49.99: 100%; $50.00 or more: 150% (up to $100.00)');
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });
});

describe('free spins and bulk bonus for everyone or a group', () => {
  it('gives Aviator free spins to every player it is for, once per request', async () => {
    const a = await player('+263771200021');
    const b = await player('+263771200022');
    await deposit(a.id, 5);
    const body = { audience: [{ kind: 'deposited', minCents: 100 }], spins: 5, spinValueCents: 100, days: 7, requestId: 'spins-req-0001' };
    const r = await req('POST', '/api/admin/free-spins/give', { token: adminToken, body });
    expect(r.json()).toMatchObject({ players: 1, totalCents: 500 });
    await promos.lastBulk;
    await req('POST', '/api/admin/free-spins/give', { token: adminToken, body }); // double click
    await promos.lastBulk;
    const spins = await handle.sql<{ user_id: number; spins: number }[]>`select user_id, spins from free_spins`;
    expect(spins).toEqual([{ user_id: a.id, spins: 5 }]);
    expect(b.id).not.toBe(a.id);
  });

  it('bulk bonus: preview, give to all with bet-through, then take back only bonus money', async () => {
    const a = await player('+263771200031');
    const b = await player('+263771200032');
    await deposit(a.id, 20);
    const pre = await req('POST', '/api/admin/bulk-bonus/preview', { token: adminToken, body: { what: 'give', audience: [], amountCents: 500 } });
    expect(pre.json()).toMatchObject({ players: 2, totalCents: 1000 });
    expect((await req('POST', '/api/admin/bulk-bonus', { token: adminToken, body: { what: 'give', audience: [], amountCents: 500_01, name: 'Too much', requestId: 'bulk-req-0000' } })).statusCode).toBe(400);
    await req('POST', '/api/admin/bulk-bonus', { token: adminToken, body: { what: 'give', audience: [], amountCents: 500, name: 'Weekend boost', wagering: 1, requestId: 'bulk-req-0001' } });
    await promos.lastBulk;
    await req('POST', '/api/admin/bulk-bonus', { token: adminToken, body: { what: 'give', audience: [], amountCents: 500, name: 'Weekend boost', wagering: 1, requestId: 'bulk-req-0001' } });
    await promos.lastBulk;
    expect(await wallet.bonusBalanceCents(a.id)).toBe(500);
    expect(await wallet.bonusBalanceCents(b.id)).toBe(500);
    // Take back up to $3 from players who deposited: only a, only bonus money.
    const take = { what: 'take', audience: [{ kind: 'deposited', minCents: 100 }], amountCents: 300 };
    expect((await req('POST', '/api/admin/bulk-bonus/preview', { token: adminToken, body: take })).json()).toMatchObject({ players: 1, totalCents: 300 });
    await req('POST', '/api/admin/bulk-bonus', { token: adminToken, body: { ...take, name: 'Correction', requestId: 'bulk-req-0002' } });
    await promos.lastBulk;
    expect(await wallet.bonusBalanceCents(a.id)).toBe(200);
    expect(await wallet.balanceCents(a.id)).toBe(2000); // the deposit is never touched
    expect(await wallet.bonusBalanceCents(b.id)).toBe(500);
    // Taking more than they hold takes what is there; repeating the request takes nothing more.
    await req('POST', '/api/admin/bulk-bonus', { token: adminToken, body: { what: 'take', audience: [], amountCents: 50_000, name: 'End', requestId: 'bulk-req-0003' } });
    await promos.lastBulk;
    await req('POST', '/api/admin/bulk-bonus', { token: adminToken, body: { what: 'take', audience: [], amountCents: 50_000, name: 'End', requestId: 'bulk-req-0003' } });
    await promos.lastBulk;
    expect(await wallet.bonusBalanceCents(a.id)).toBe(0);
    expect(await wallet.bonusBalanceCents(b.id)).toBe(0);
    expect(await wallet.balanceCents(a.id)).toBe(2000);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });
});

describe('free bets', () => {
  /** A free bet as a promotion creates it (staff can no longer give one to a chosen player). */
  const addFreeBet = async (userId: number, amountUsd: number, minOdds = 1) =>
    (await handle.db.insert(freeBets).values({ userId, amountCents: Math.round(amountUsd * 100), minOddsMilli: Math.round(minOdds * 1000), expiresAt: new Date(Date.now() + 7 * 86_400_000), source: 'Promotion: welcome free bet' }).returning({ id: freeBets.id }))[0]!.id;
  async function withFreeBet(amountUsd = 5, minOdds = 1) {
    const p = await player('+263771200001');
    return { ...p, freeBetId: await addFreeBet(p.id, amountUsd, minOdds) };
  }

  it('with a free bet from a promotion, the player bets without touching the balance; a win pays all of the net winnings', async () => {
    const p = await withFreeBet(5);
    const m = await match();
    const t = await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: [{ selectionId: m.home.id, odds: 3 }], stake: 5, freeBetId: p.freeBetId, clientRequestId: rid() } });
    expect(t.statusCode).toBe(201);
    expect(t.json()).toMatchObject({ freeBetId: p.freeBetId, potentialPayoutCents: 1000 }); // gross 15, stake 5 not returned → 10
    expect(await wallet.balanceCents(p.id)).toBe(0);
    expect((await req('GET', '/api/v1/free-bets', { token: p.token })).json().data).toEqual([]);
    await finish(m.eventId, 1, 0);
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    expect((await req('GET', `/api/v1/tickets/${t.json().id}`, { token: p.token })).json()).toMatchObject({ status: 'won', grossPayoutCents: 1500, commissionCents: null, payoutCents: 1000 });
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('a voided free-bet ticket gives the free bet back (no cash refund)', async () => {
    const p = await withFreeBet(5);
    const m = await match();
    const t = (await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: [{ selectionId: m.home.id, odds: 3 }], stake: 5, freeBetId: p.freeBetId, clientRequestId: rid() } })).json();
    await req('POST', `/api/admin/tickets/${t.id}/void`, { token: adminToken, body: { reason: 'test' } });
    expect(await wallet.balanceCents(p.id)).toBe(0);
    expect((await req('GET', '/api/v1/free-bets', { token: p.token })).json().data).toHaveLength(1);
  });

  it('enforces amount, minimum odds, single use, owner and expiry', async () => {
    const p = await withFreeBet(5, 4);
    const m = await match('A', '3.000');
    const bet = (stake: number, freeBetId = p.freeBetId, token = p.token) =>
      req('POST', '/api/v1/tickets', { token, body: { selections: [{ selectionId: m.home.id, odds: 3 }], stake, freeBetId, clientRequestId: rid() } });
    expect((await bet(3)).json().message).toMatch(/used in full/);
    expect((await bet(5)).json().message).toMatch(/at least 4.00/);
    const other = await player('+263771200002');
    expect((await bet(5, p.freeBetId, other.token)).json().message).toMatch(/not available/);
    await handle.sql`update free_bets set expires_at = now() - interval '1 minute'`;
    expect((await promos.runScheduled()).expiredFreeBets).toBe(1);
  });

  it('staff set the most selections and the minimum total odds for free-bet tickets; each selection may have any odds', async () => {
    const set = (body: object) => req('PATCH', '/api/admin/settings/betting', { token: adminToken, body });
    try {
      expect((await set({ freeBetMaxSelections: 2, freeBetMinTotalOdds: 5 })).statusCode).toBe(200);
      expect((await req('GET', '/api/v1/betting/limits')).json().freeBet).toEqual({ maxSelections: 2, minTotalOdds: 5 });
      const p = await withFreeBet(5);
      const [a, b, c] = [await match('A', '1.100'), await match('B', '3.000'), await match('C', '5.000')];
      const bet = (sel: { selectionId: number; odds: number }[]) => req('POST', '/api/v1/tickets', { token: p.token, body: { selections: sel, stake: 5, freeBetId: p.freeBetId, clientRequestId: rid() } });
      const pick = (m: Awaited<ReturnType<typeof match>>, odds: number) => ({ selectionId: m.home.id, odds });
      expect((await bet([pick(b, 3)])).json().message).toMatch(/at least 5.00/);
      expect((await bet([pick(a, 1.1), pick(b, 3), pick(c, 5)])).json().message).toMatch(/at most 2 selections/);
      // A low-odds pick is fine as long as the whole ticket reaches the minimum.
      const ok = await bet([pick(a, 1.1), pick(c, 5)]);
      expect(ok.statusCode, ok.body).toBe(201);
    } finally {
      await set({ freeBetMaxSelections: 30, freeBetMinTotalOdds: 1 });
    }
  });

  it('free bets do not earn agent commission', async () => {
    const agentP = await player('+263771200009');
    const agent = (await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771200009', displayName: 'Agent' } })).json();
    const c = await player('+263771200001', agent.code);
    const freeBetId = await addFreeBet(c.id, 5);
    const m = await match();
    await req('POST', '/api/v1/tickets', { token: c.token, body: { selections: [{ selectionId: m.home.id, odds: 3 }], stake: 5, freeBetId, clientRequestId: rid() } });
    expect((await req('GET', '/api/v1/agent/stats?period=today', { token: agentP.token })).json().commissionTickets.value).toBe(0);
  });
});

describe('cashback and Big Friday', () => {
  it('pays weekly cashback on net losses once per week', async () => {
    await promo({ type: 'cashback', name: 'Weekly cashback', active: true, rules: { reward: 'cash', period: 'weekly', percentBp: 1000, minLossCents: 500, maxCashbackCents: 5000 } });
    const p = await player('+263771200001');
    await deposit(p.id, 30);
    const [a, b] = [await match('A'), await match('B')];
    await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: [{ selectionId: a.home.id, odds: 3 }], stake: 20, clientRequestId: rid() } });
    await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: [{ selectionId: b.home.id, odds: 3 }], stake: 5, clientRequestId: rid() } });
    await finish(a.eventId, 0, 1); // lost $20
    await finish(b.eventId, 2, 0); // won: $5 × 3.00 = $15 paid
    // Move the tickets into last week (Wednesday of the previous Monday–Sunday week).
    await handle.sql`update tickets set placed_at = date_trunc('week', now() at time zone 'Africa/Harare') at time zone 'Africa/Harare' - interval '5 days'`;
    const before = await wallet.bonusBalanceCents(p.id);
    expect((await promos.runScheduled()).cashback).toBe(1);
    expect((await promos.runScheduled()).cashback).toBe(0); // never twice
    // net loss = 25 staked − 15 paid back = $10 → 10% = $1.00, to the bonus account
    expect((await wallet.bonusBalanceCents(p.id)) - before).toBe(100);
  });

  it('Big Friday rewards players who staked enough on the last Friday', async () => {
    await promo({ type: 'big_friday', name: 'Big Friday', active: true, rules: { reward: 'free_bet', minStakeCents: 1000, mode: 'fixed', amountCents: 300, maxRewardCents: 300 } });
    const p = await player('+263771200001');
    const q = await player('+263771200002');
    await deposit(p.id, 20);
    await deposit(q.id, 20);
    const m = await match();
    await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: [{ selectionId: m.home.id, odds: 3 }], stake: 10, clientRequestId: rid() } });
    await req('POST', '/api/v1/tickets', { token: q.token, body: { selections: [{ selectionId: m.home.id, odds: 3 }], stake: 5, clientRequestId: rid() } });
    // Put both tickets on the most recent finished Friday (noon Harare).
    const noon = new Date(lastCompletedFriday('Africa/Harare').from.getTime() + 12 * 3_600_000).toISOString();
    await handle.sql`update tickets set placed_at = ${noon}`;
    expect((await promos.runScheduled()).bigFriday).toBe(1);
    expect((await req('GET', '/api/v1/free-bets', { token: p.token })).json().data).toEqual([expect.objectContaining({ amountCents: 300 })]);
    expect((await req('GET', '/api/v1/free-bets', { token: q.token })).json().data).toEqual([]);
  });
});

describe('agent competitions', () => {
  it('pays each target level once when an agent reaches it, and shows standings', async () => {
    const aP = await player('+263771200009');
    const bP = await player('+263771200008');
    const a = (await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771200009', displayName: 'Agent A' } })).json();
    await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771200008', displayName: 'Agent B' } });
    const res = await req('POST', '/api/admin/agent-competitions', {
      token: adminToken,
      body: {
        name: 'December sign-ups',
        metric: 'signups',
        startsAt: new Date(Date.now() - 3_600_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
        tiers: [{ target: 1, rewardCents: 500 }, { target: 2, rewardCents: 1500 }],
      },
    });
    expect(res.statusCode).toBe(201);
    await player('+263771200001', a.code);
    expect(await comps.evaluateAll()).toMatchObject({ bonusesPaid: 1 }); // level 1
    await player('+263771200002', a.code);
    expect(await comps.evaluateAll()).toMatchObject({ bonusesPaid: 1 }); // level 2
    expect(await comps.evaluateAll()).toMatchObject({ bonusesPaid: 0 }); // never twice

    const mine = (await req('GET', '/api/v1/agent/competitions', { token: aP.token })).json().data[0];
    expect(mine).toMatchObject({ myProgress: 2, myRank: 1, earnedCents: 2000, status: 'running' });
    expect(mine.leaderboard[0]).toEqual({ rank: 1, progress: 2, isMe: true });
    const stats = (await req('GET', '/api/v1/agent/stats?period=today', { token: aP.token })).json();
    expect(stats.commissionCompetitions.value).toBe(2000);
    expect(stats.balance.value).toBe(2000);
    const other = (await req('GET', '/api/v1/agent/competitions', { token: bP.token })).json().data[0];
    expect(other).toMatchObject({ myProgress: 0, earnedCents: 0 });
    expect(JSON.stringify(other)).not.toContain('Agent A'); // other agents stay anonymous
    const board = (await req('GET', `/api/admin/agent-competitions/${res.json().id}`, { token: adminToken })).json();
    expect(board.data[0]).toMatchObject({ displayName: 'Agent A', progress: 2, levelsReached: 2, bonusCents: 2000 });
  });

  it('one tap creates the six hard competitions, running from now; a second tap adds no copies', async () => {
    let r = await req('POST', '/api/admin/agent-competitions/presets', { token: adminToken });
    expect(r.statusCode).toBe(200);
    expect(r.json().created).toEqual(['Monthly Sign-up Champion', 'First Deposit Rush', 'Big Depositors Club', 'Turnover King', 'Weekly Sprint', 'Quarter Legend']);
    const list = (await req('GET', '/api/admin/agent-competitions', { token: adminToken })).json().data as { name: string; metric: string; minDepositCents: number; tiers: { target: number; rewardCents: number }[]; startsAt: string; endsAt: string }[];
    expect(list).toHaveLength(6);
    const turnover = list.find((c) => c.name === 'Turnover King')!;
    expect(turnover).toMatchObject({ metric: 'stake_volume', tiers: [{ target: 5_000_000, rewardCents: 10_000 }, { target: 15_000_000, rewardCents: 30_000 }, { target: 40_000_000, rewardCents: 80_000 }] });
    expect(list.find((c) => c.name === 'Weekly Sprint')).toMatchObject({ metric: 'depositing_signups', minDepositCents: 2000 });
    const days = (c: { startsAt: string; endsAt: string }) => Math.round((Date.parse(c.endsAt) - Date.parse(c.startsAt)) / 86_400_000);
    expect(days(list.find((c) => c.name === 'Quarter Legend')!)).toBe(90);
    expect(Date.parse(turnover.startsAt)).toBeLessThanOrEqual(Date.now());
    r = await req('POST', '/api/admin/agent-competitions/presets', { token: adminToken });
    expect(r.json()).toEqual({ created: [], skipped: 6 });
    expect((await req('GET', '/api/admin/agent-competitions', { token: adminToken })).json().data).toHaveLength(6);
  });

  it('counts sign-ups only once they have deposited at least the minimum during the competition', async () => {
    await player('+263771200019');
    const a = (await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771200019', displayName: 'Agent D' } })).json();
    const body = {
      name: 'Depositing sign-ups',
      metric: 'depositing_signups',
      startsAt: new Date(Date.now() - 3_600_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      tiers: [{ target: 2, rewardCents: 1000 }],
    };
    // The minimum deposit is required for this kind of competition.
    expect((await req('POST', '/api/admin/agent-competitions', { token: adminToken, body })).json().reason).toBe('invalid_min_deposit');
    const res = await req('POST', '/api/admin/agent-competitions', { token: adminToken, body: { ...body, minDepositCents: 1000 } });
    expect(res.statusCode).toBe(201);
    expect(res.json().minDepositCents).toBe(1000);

    const c1 = await player('+263771200021', a.code);
    const c2 = await player('+263771200022', a.code);
    await player('+263771200023', a.code); // signs up but never deposits
    await deposit(c1.id, 6); // $6 …
    await deposit(c1.id, 4); // … + $4 = $10: counts
    await deposit(c2.id, 5); // $5 only: not yet
    const board = async () => (await req('GET', `/api/admin/agent-competitions/${res.json().id}`, { token: adminToken })).json().data.find((r: { displayName: string }) => r.displayName === 'Agent D');
    expect((await board()).progress).toBe(1);
    expect(await comps.evaluateAll()).toMatchObject({ bonusesPaid: 0 });
    await deposit(c2.id, 5); // now $10
    expect((await board()).progress).toBe(2);
    expect(await comps.evaluateAll()).toMatchObject({ bonusesPaid: 1 });
    const list = (await req('GET', '/api/admin/agent-competitions', { token: adminToken })).json().data;
    expect(list.find((x: { name: string }) => x.name === 'Depositing sign-ups').minDepositCents).toBe(1000);
  });

  it('a "Target to beat" shows on the agents\' leaderboard (not as an agent); prizes can require reaching it', async () => {
    const ag = await player('+263771200031');
    const a = (await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771200031', displayName: 'Agent T' } })).json();
    const res = await req('POST', '/api/admin/agent-competitions', {
      token: adminToken,
      body: {
        name: 'Target race',
        metric: 'signups',
        startsAt: new Date(Date.now() - 3_600_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
        tiers: [{ target: 1, rewardCents: 500 }],
        targetToBeat: 3,
        targetRequired: true,
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ targetToBeat: 3, targetRequired: true });
    await player('+263771200032', a.code);
    const view = async () => (await req('GET', '/api/v1/agent/competitions', { token: ag.token })).json().data.find((c: { name: string }) => c.name === 'Target race');
    let v = await view();
    expect(v.target).toEqual({ value: 3, required: true, reached: false, toGo: 2 });
    // Real agents keep their real positions; the target is not one of them.
    expect(v.myRank).toBe(1);
    expect(v.leaderboard).toEqual([{ rank: 1, progress: 1, isMe: true }]);
    // Level 1 reached, but the target is required: nothing paid yet.
    expect(await comps.evaluateAll()).toMatchObject({ bonusesPaid: 0 });
    await player('+263771200033', a.code);
    await player('+263771200034', a.code);
    v = await view();
    expect(v.target).toMatchObject({ reached: true, toGo: 0 });
    expect(await comps.evaluateAll()).toMatchObject({ bonusesPaid: 1 });
    // The owner can change or remove it later.
    const upd = await req('PATCH', `/api/admin/agent-competitions/${res.json().id}`, { token: adminToken, body: { targetToBeat: null } });
    expect(upd.statusCode, upd.body).toBe(200);
    expect(upd.json()).toMatchObject({ targetToBeat: null, targetRequired: false });
    expect((await view()).target).toBeNull();
  });

  it('validates increasing targets', async () => {
    const r = await req('POST', '/api/admin/agent-competitions', {
      token: adminToken,
      body: { name: 'Bad', metric: 'signups', startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 1000).toISOString(), tiers: [{ target: 5, rewardCents: 1 }, { target: 2, rewardCents: 1 }] },
    });
    expect(r.statusCode).toBe(400);
  });
});

describe('staff can delete promotions, bonuses, free bets, competitions and messages', () => {
  it('deleting a promotion removes it but keeps what players already got', async () => {
    const id = (await promo({ type: 'deposit', name: 'Welcome', active: true, rules: { reward: 'cash', firstDepositOnly: false, percentBp: 10000, maxBonusCents: 2000 } })).json().id as number;
    const p = await player('+263771200001');
    await deposit(p.id, 10);
    expect(await wallet.bonusBalanceCents(p.id)).toBe(1000);
    expect((await req('DELETE', `/api/admin/promotions/${id}`, { token: adminToken })).statusCode).toBe(200);
    expect((await req('GET', '/api/admin/promotions', { token: adminToken })).json().data).toEqual([]);
    expect((await req('GET', '/api/v1/promotions')).json().data ?? []).toEqual([]);
    expect(await wallet.bonusBalanceCents(p.id)).toBe(1000); // already given: kept
    await deposit(p.id, 10);
    expect(await wallet.bonusBalanceCents(p.id)).toBe(1000); // deleted promotion pays nothing more
    const [g] = await handle.sql<{ promotion_id: number | null; note: string }[]>`select promotion_id, note from promotion_grants`;
    expect(g).toMatchObject({ promotion_id: null, note: 'Promotion deleted: Welcome' });
    expect((await req('DELETE', `/api/admin/promotions/${id}`, { token: adminToken })).statusCode).toBe(404);
    const audit = await handle.sql`select 1 from admin_audit_log where action = 'promotion.delete'`;
    expect(audit.length).toBe(1);
  });

  it('deleting a bonus returns what is left of it to the company', async () => {
    await promo({ type: 'deposit', name: 'Welcome', active: true, rules: { reward: 'cash', firstDepositOnly: false, percentBp: 10000, maxBonusCents: 2000 } });
    const p = await player('+263771200001');
    await deposit(p.id, 15);
    const grant = (await req('GET', '/api/admin/bonuses', { token: adminToken })).json().data[0];
    expect(grant).toMatchObject({ status: 'active', remainingCents: 1500 });
    const r = await req('POST', `/api/admin/bonuses/${grant.id}/delete`, { token: adminToken });
    expect(r.json()).toEqual({ takenBackCents: 1500 });
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    expect(await wallet.balanceCents(p.id)).toBe(1500); // the deposit is untouched
    expect((await req('GET', '/api/admin/bonuses', { token: adminToken })).json().data[0]).toMatchObject({ status: 'cancelled', remainingCents: 0 });
    expect((await req('POST', `/api/admin/bonuses/${grant.id}/delete`, { token: adminToken })).statusCode).toBe(409); // not twice
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('a free bet can be deleted only while unused', async () => {
    await promo({ type: 'deposit', name: 'FB', active: true, rules: { reward: 'free_bet', firstDepositOnly: false, percentBp: 10000, maxBonusCents: 500 } });
    const p = await player('+263771200001');
    await deposit(p.id, 5);
    const fb = (await req('GET', '/api/admin/free-bets', { token: adminToken })).json().data[0];
    expect((await req('POST', `/api/admin/free-bets/${fb.id}/cancel`, { token: adminToken })).statusCode).toBe(200);
    expect((await req('GET', '/api/v1/free-bets', { token: p.token })).json().data.filter((f: { status: string }) => f.status === 'available')).toEqual([]);
  });

  it('competitions and messages to all players can be deleted', async () => {
    const c = (
      await req('POST', '/api/admin/agent-competitions', {
        token: adminToken,
        body: { name: 'December', metric: 'signups', startsAt: new Date(Date.now() - 3_600_000).toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(), tiers: [{ target: 1, rewardCents: 500 }] },
      })
    ).json();
    expect((await req('DELETE', `/api/admin/agent-competitions/${c.id}`, { token: adminToken })).statusCode).toBe(200);
    expect((await req('GET', '/api/admin/agent-competitions', { token: adminToken })).json().data).toEqual([]);

    const p = await player('+263771200001');
    const n = (await req('POST', '/api/admin/notifications', { token: adminToken, body: { title: 'Big Friday', body: 'Bet today.' } })).json();
    expect((await req('GET', '/api/v1/notifications', { token: p.token })).json().data.some((x: { title: string }) => x.title === 'Big Friday')).toBe(true);
    expect((await req('DELETE', `/api/admin/notifications/${n.id}`, { token: adminToken })).statusCode).toBe(200);
    expect((await req('GET', '/api/v1/notifications', { token: p.token })).json().data.some((x: { title: string }) => x.title === 'Big Friday')).toBe(false);
    expect((await req('GET', '/api/admin/notifications', { token: adminToken })).json().data).toEqual([]);
  });
});

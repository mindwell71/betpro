import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';
import { BonusService } from '../src/wallet/bonus.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let betting: BettingService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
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

describe('analytics', () => {
  it('reports deposits, sportsbook profit, casino separately, costs and site profit from the ledger', async () => {
    const agentP = await player('+263771200009');
    void agentP;
    const agent = (await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771200009', displayName: 'Agent' } })).json();
    await promo({ type: 'deposit', name: 'Welcome', active: true, rules: { reward: 'cash', firstDepositOnly: true, percentBp: 1000, maxBonusCents: 500 } });
    const c = await player('+263771200001', agent.code);
    await deposit(c.id, 30); // bonus 10% = $3; agent 25% of $30 capped at $3
    // Bonus money is used first; this test bets the deposit, so the bonus is left to expire unused.
    await handle.sql`update bonus_grants set expires_at = now() - interval '1 minute' where user_id = ${c.id}`;
    await req('POST', `/api/admin/players/${c.id}/wallet`, { token: adminToken, body: { type: 'credit', amountUsd: 1, note: 'goodwill', requestId: rid() } });
    const [a, b] = [await match('A'), await match('B')];
    await req('POST', '/api/v1/tickets', { token: c.token, body: { selections: [{ selectionId: a.home.id, odds: 3 }], stake: 10, clientRequestId: rid() } });
    await req('POST', '/api/v1/tickets', { token: c.token, body: { selections: [{ selectionId: b.home.id, odds: 3 }], stake: 5, clientRequestId: rid() } });
    await finish(a.eventId, 1, 0); // won: $10 × 3.00 = $30 paid in full
    await finish(b.eventId, 0, 2); // lost

    const r = await req('GET', '/api/admin/analytics?period=today', { token: adminToken });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.money).toMatchObject({ depositsCents: 3000, depositCount: 1, depositors: 1, withdrawalsCents: 0, netDepositsCents: 3000 });
    expect(d.sportsbook).toMatchObject({ stakesCents: 1500, payoutsCents: 3000, paidToPlayersCents: 3000 });
    expect(d.sportsbook).not.toHaveProperty('houseCommissionCents');
    // sportsbook profit = 15 staked − 30 paid = −$15
    expect(d.profit).toMatchObject({
      sportsbookProfitCents: -1500,
      casinoProfitCents: 0,
      casinoAvailable: false,
      // Bonuses now go to the bonus account: their cost shows when a bonus ticket wins, not when given.
      bonusesCents: 0,
      agentCommissionCents: 300 + 300 + 150,
      adjustmentsCents: 100,
      siteProfitCents: -1500 - 750 - 100,
    });
    expect(d.promotions).toMatchObject({ bonusAccountGivenCents: 300, bonusAccountUnusedCents: 300 });
    expect(d.tickets).toMatchObject({ placed: 2, won: 1, lost: 1, open: 0, winRateBp: 5000, averageStakeCents: 750, biggestPayoutCents: 3000, bettors: 1 });
    expect(d.players).toMatchObject({ newPlayers: 2, viaAgents: 1, firstDepositors: 1, balancesNowCents: 3000 + 100 - 1500 + 3000 });
    expect(d.series.unit).toBe('day');
    expect(d.series.rows).toHaveLength(1);
    expect(d.series.rows[0]).toMatchObject({ depositsCents: 3000, sportsbookProfitCents: -1500 });
    expect(d.period.timeZone).toBe('Africa/Harare');
  });

  it('keeps bonus money apart: a winning bonus ticket is a promotion cost, not sportsbook stakes or payouts', async () => {
    const c = await player('+263771200031');
    await deposit(c.id, 20);
    await handle.db.transaction((tx) =>
      app.get(BonusService).credit(tx, { userId: c.id, amountCents: 500, source: 'Promotion: gift', reference: `test:${rid()}`, expiresAt: new Date(Date.now() + 86_400_000) }),
    );
    expect(await wallet.bonusBalanceCents(c.id)).toBe(500);
    const [a, b, m, k] = [await match('A'), await match('B'), await match('C'), await match('D')];
    // Real money: $10 at 3.00 wins $30.
    expect((await req('POST', '/api/v1/tickets', { token: c.token, body: { selections: [{ selectionId: a.home.id, odds: 3 }], stake: 10, clientRequestId: rid() } })).statusCode).toBe(201);
    // Bonus ticket: the whole $5 bonus on three selections (a winning ticket).
    const bt = await req('POST', '/api/v1/tickets', { token: c.token, body: { selections: [b, m, k].map((x) => ({ selectionId: x.home.id, odds: 3 })), stake: 5, clientRequestId: rid(), useBonus: true } });
    expect(bt.statusCode, bt.body).toBe(201);
    for (const e of [a, b, m, k]) await finish(e.eventId, 1, 0);
    const d = (await req('GET', '/api/admin/analytics?period=today', { token: adminToken })).json();
    // Only real money in the sportsbook figures.
    expect(d.sportsbook).toMatchObject({ stakesCents: 1000, payoutsCents: 3000 });
    expect(d.profit.sportsbookProfitCents).toBe(-2000);
    const promoWin = d.profit.promoWinningsCents;
    expect(promoWin).toBeGreaterThan(0);
    expect(d.promotions.bonusTicketWinningsCents).toBe(promoWin);
    // Site profit still counts what the bonus ticket really cost.
    expect(d.profit.siteProfitCents).toBe(-2000 - promoWin);
    expect(d.series.rows[0].sportsbookProfitCents).toBe(-2000);
  });

  it('is empty for a period with no activity and needs an admin', async () => {
    const d = (await req('GET', '/api/admin/analytics?period=custom&from=2020-01-01&to=2020-01-31', { token: adminToken })).json();
    expect(d.money.depositsCents).toBe(0);
    expect(d.profit.siteProfitCents).toBe(0);
    expect(d.series.unit).toBe('day');
    expect((await req('GET', '/api/admin/analytics')).statusCode).toBe(401);
    expect((await req('GET', '/api/admin/analytics?period=custom', { token: adminToken })).statusCode).toBe(400);
  });
});

describe('dashboard', () => {
  const place = (token: string, selectionId: number, odds: number, stake: number) =>
    req('POST', '/api/v1/tickets', { token, body: { selections: [{ selectionId, odds }], stake, clientRequestId: rid() } });

  it('shows open-bet risk, the matches with most at risk, money held for players, big wins and the last 7 days', async () => {
    const a = await player('+263771880001');
    const b = await player('+263771880002');
    await deposit(a.id, 50);
    await deposit(b.id, 20);
    const m1 = await match('Big', '3.000');
    const m2 = await match('Small', '2.000');
    expect((await place(a.token, m1.home.id, 3, 10)).statusCode).toBe(201); // could pay $30
    expect((await place(b.token, m2.home.id, 2, 5)).statusCode).toBe(201); // could pay $10
    const m3 = await match('Done', '2.000');
    expect((await place(b.token, m3.home.id, 2, 4)).statusCode).toBe(201);
    await finish(m3.eventId, 1, 0); // b wins $8

    const d = (await req('GET', '/api/admin/analytics/dashboard', { token: adminToken })).json();
    expect(d.openBets).toMatchObject({ tickets: 2, stakesCents: 1500, liabilityCents: 4000, biggestCents: 3000 });
    expect(d.topTickets.map((t: { potentialCents: number }) => t.potentialCents)).toEqual([3000, 1000]);
    expect(d.topTickets[0]).toMatchObject({ userId: a.id, stakeCents: 1000, odds: 3, legs: 1, freeBet: false, bonus: false });
    expect(d.topMatches.map((m: { name: string; liabilityCents: number }) => [m.name, m.liabilityCents])).toEqual([['Big H v Big A', 3000], ['Small H v Small A', 1000]]);
    // a: 50 − 10 = 40; b: 20 − 5 − 4 + 8 = 19
    expect(d.funds).toMatchObject({ mainCents: 5900, fundedWallets: 2, bonusCents: 0, pendingWithdrawalsCents: 0, agentsLockedCents: 0 });
    expect(d.bigWins).toEqual([expect.objectContaining({ userId: b.id, stakeCents: 400, payoutCents: 800 })]);
    expect(d.last7Days).toHaveLength(7);
    // Today: stakes 10 + 5 + 4 = 19; profit 19 − 8 = 11.
    expect(d.last7Days[6]).toMatchObject({ stakesCents: 1900, profitCents: 1100 });
    expect((await req('GET', '/api/admin/analytics/dashboard')).statusCode).toBe(401);
  });
});


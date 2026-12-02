import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemorySender, SMS_SENDER } from '../src/sms/sms';
import { hashPassword } from '../src/common/password';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let sms: MemorySender;
let adminToken: string;
let betting: BettingService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const rid = () => `req-${Date.now()}-${++seq}`;

async function player(phone: string, referralCode?: string) {
  await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } });
  const code = /(\d{6})/.exec(sms.outbox.at(-1)!.text)![1];
  const token = (await req('POST', '/api/v1/auth/verify-phone', { body: { phone, code } })).json().token as string;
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
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', SMS_PROVIDER: 'memory', SMS_MAX_PER_IP_PER_HOUR: '100000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  sms = app.get(SMS_SENDER);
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
  sms.outbox.length = 0;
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
    await req('POST', `/api/admin/players/${c.id}/wallet`, { token: adminToken, body: { type: 'credit', amountUsd: 1, note: 'goodwill', requestId: rid() } });
    const [a, b] = [await match('A'), await match('B')];
    await req('POST', '/api/v1/tickets', { token: c.token, body: { selections: [{ selectionId: a.home.id, odds: 3 }], stake: 10, clientRequestId: rid() } });
    await req('POST', '/api/v1/tickets', { token: c.token, body: { selections: [{ selectionId: b.home.id, odds: 3 }], stake: 5, clientRequestId: rid() } });
    await finish(a.eventId, 1, 0); // won: gross $30, commission 40% of $20 = $8, paid $22
    await finish(b.eventId, 0, 2); // lost

    const r = await req('GET', '/api/admin/analytics?period=today', { token: adminToken });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.money).toMatchObject({ depositsCents: 3000, depositCount: 1, depositors: 1, withdrawalsCents: 0, netDepositsCents: 3000 });
    expect(d.sportsbook).toMatchObject({ stakesCents: 1500, payoutsCents: 3000, houseCommissionCents: 800, paidToPlayersCents: 2200 });
    // sportsbook profit = 15 staked − 22 paid = −$7
    expect(d.profit).toMatchObject({
      sportsbookProfitCents: -700,
      casinoProfitCents: 0,
      casinoAvailable: false,
      // Bonuses now go to the bonus account: their cost shows when a bonus ticket wins, not when given.
      bonusesCents: 0,
      agentCommissionCents: 300 + 300 + 150,
      adjustmentsCents: 100,
      siteProfitCents: -700 - 750 - 100,
    });
    expect(d.promotions).toMatchObject({ bonusAccountGivenCents: 300, bonusAccountUnusedCents: 300 });
    expect(d.tickets).toMatchObject({ placed: 2, won: 1, lost: 1, open: 0, winRateBp: 5000, averageStakeCents: 750, biggestPayoutCents: 2200, bettors: 1 });
    expect(d.players).toMatchObject({ newPlayers: 2, viaAgents: 1, firstDepositors: 1, balancesNowCents: 3000 + 100 - 1500 + 2200 });
    expect(d.series.unit).toBe('day');
    expect(d.series.rows).toHaveLength(1);
    expect(d.series.rows[0]).toMatchObject({ depositsCents: 3000, sportsbookProfitCents: -700 });
    expect(d.period.timeZone).toBe('Africa/Harare');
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

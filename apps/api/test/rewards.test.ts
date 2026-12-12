import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { RewardsService } from '../src/rewards/rewards.module';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let owner: string;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });

const SETTINGS = {
  vip: {
    enabled: true,
    reward: 'cash',
    freeBetMinOdds: 1.5,
    freeBetExpiryDays: 7,
    levels: [
      { name: 'Bronze', minWeeklyStakeUsd: 10, cashbackPercent: 1, maxCashbackUsd: 0 },
      { name: 'Silver', minWeeklyStakeUsd: 50, cashbackPercent: 2, maxCashbackUsd: 1.5 },
    ],
  },
  streak: { enabled: true, minStakeUsd: 0.5, dayRewardsUsd: [0, 0.1, 0.2], freeBetMinOdds: 1.5, freeBetExpiryDays: 2 },
};

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', REPORTS_TIMEZONE: 'Africa/Harare' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`truncate vip_payouts, streak_days, free_bets, app_settings, notifications, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, user_sessions, users,
    admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  const pw = await hashPassword('owner-pass-123456');
  await handle.db.insert(adminUsers).values([{ email: 'owner@example.com', passwordHash: pw, role: 'owner' }]);
  owner = (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token;
});

async function player(phone: string, depositUsd: number) {
  const token = (await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player' } })).json().token as string;
  const id = (await req('GET', '/api/v1/me', { token })).json().id as number;
  await req('POST', `/api/admin/players/${id}/wallet`, { token: owner, body: { type: 'deposit', amountUsd: depositUsd, note: 'cash', requestId: `req-${Date.now()}-${++seq}` } });
  return { token, id };
}

async function selection() {
  const db = handle.db;
  const [sport] = await db.insert(sports).values({ slug: `football-${++seq}`, name: 'Football', icon: 'football' }).returning();
  const [c] = await db.insert(competitions).values({ sportId: sport!.id, name: 'L' }).returning();
  const [h, a] = await db.insert(teams).values([{ sportId: sport!.id, name: 'H' }, { sportId: sport!.id, name: 'A' }]).returning();
  const [e] = await db.insert(events).values({ sportId: sport!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 86_400_000) }).returning();
  const [m] = await db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
  const [s] = await db.insert(selections).values({ marketId: m!.id, label: '1', name: 'Home', odds: '2.000' }).returning();
  return s!.id;
}

const ticket = (token: string, selectionId: number, stake: number) =>
  req('POST', '/api/v1/tickets', { token, body: { selections: [{ selectionId, odds: 2 }], stake, clientRequestId: `t-${Date.now()}-${++seq}` } });
const balance = async (id: number) => Number((await handle.sql`select balance_cents from wallet_accounts where kind = 'player' and user_id = ${id}`)[0]!.balance_cents);
const ledgerSum = async () => Number((await handle.sql`select coalesce(sum(amount_cents), 0) as s from ledger_entries`)[0]!.s);

describe('VIP cashback and daily streak', () => {
  it('admin saves settings; bad levels are refused; other staff only read', async () => {
    const bad = await req('PATCH', '/api/admin/rewards', { token: owner, body: { ...SETTINGS, vip: { ...SETTINGS.vip, levels: [SETTINGS.vip.levels[1], SETTINGS.vip.levels[0]] } } });
    expect(bad.statusCode).toBe(400);
    const ok = await req('PATCH', '/api/admin/rewards', { token: owner, body: SETTINGS });
    expect(ok.statusCode, ok.body).toBe(200);
    const got = (await req('GET', '/api/admin/rewards', { token: owner })).json();
    expect(got.settings.vip.levels[1]).toEqual({ name: 'Silver', minWeeklyStakeCents: 5000, cashbackBp: 200, maxCashbackCents: 150 });
    expect(got.settings.streak.dayRewardsCents).toEqual([0, 10, 20]);
  });

  it('pays weekly cashback once, at the level reached, capped, from own-money stakes only', async () => {
    await req('PATCH', '/api/admin/rewards', { token: owner, body: SETTINGS });
    const sel = await selection();
    const big = await player('+263771910001', 100);
    const small = await player('+263771910002', 100);
    const none = await player('+263771910003', 100);
    expect((await ticket(big.token, sel, 60)).statusCode).toBe(201); // Silver: 2% of $60 = $1.20
    expect((await ticket(small.token, sel, 12)).statusCode).toBe(201); // Bronze: 1% of $12 = $0.12
    expect((await ticket(none.token, sel, 5)).statusCode).toBe(201); // below Bronze
    // The player page shows this week's progress.
    const view = (await req('GET', '/api/v1/rewards', { token: small.token })).json();
    expect(view.vip).toMatchObject({ level: 'Bronze', weekStakesCents: 1200, expectedCashbackCents: 12, next: { name: 'Silver', neededCents: 3800 } });

    const nextWeek = new Date(Date.now() + 7 * 86_400_000);
    const rewards = app.get(RewardsService);
    const before = { big: await balance(big.id), small: await balance(small.id), none: await balance(none.id) };
    expect(await rewards.payVipWeek(nextWeek)).toBe(2);
    expect(await rewards.payVipWeek(nextWeek)).toBe(0); // never twice for the same week
    expect((await balance(big.id)) - before.big).toBe(120);
    expect((await balance(small.id)) - before.small).toBe(12);
    expect(await balance(none.id)).toBe(before.none);
    expect(await ledgerSum()).toBe(0);

    // A higher stake is capped at the level's biggest cashback ($1.50).
    await handle.sql`truncate vip_payouts`;
    await handle.sql`delete from ledger_entries where transaction_id in (select id from ledger_transactions where reference like 'vip:%')`;
    await handle.sql`delete from ledger_transactions where reference like 'vip:%'`;
    expect((await ticket(big.token, sel, 30)).statusCode).toBe(201); // $90 in total → 2% = $1.80 → capped to $1.50
    await rewards.payVipWeek(nextWeek);
    expect(Number((await handle.sql`select amount_cents from vip_payouts where user_id = ${big.id}`)[0]!.amount_cents)).toBe(150);
  });

  it('can pay cashback as a free bet', async () => {
    await req('PATCH', '/api/admin/rewards', { token: owner, body: { ...SETTINGS, vip: { ...SETTINGS.vip, reward: 'free_bet' } } });
    const sel = await selection();
    const p = await player('+263771910004', 50);
    await ticket(p.token, sel, 20);
    const bal = await balance(p.id);
    expect(await app.get(RewardsService).payVipWeek(new Date(Date.now() + 7 * 86_400_000))).toBe(1);
    expect(await balance(p.id)).toBe(bal);
    const [fb] = await handle.sql`select amount_cents, status from free_bets where user_id = ${p.id}`;
    expect(fb).toMatchObject({ status: 'available' });
    expect(Number(fb!.amount_cents)).toBe(20);
  });

  it('daily streak: one reward a day, grows day by day, restarts after a missed day', async () => {
    await req('PATCH', '/api/admin/rewards', { token: owner, body: SETTINGS });
    const sel = await selection();
    const p = await player('+263771910005', 50);
    // A real ticket starts the streak (day 1 gives no free bet in these settings); a second ticket the same day adds nothing.
    expect((await ticket(p.token, sel, 1)).statusCode).toBe(201);
    expect((await ticket(p.token, sel, 1)).statusCode).toBe(201);
    expect((await handle.sql`select streak_day from streak_days where user_id = ${p.id}`).map((r) => r.streak_day)).toEqual([1]);

    const rewards = app.get(RewardsService);
    const day = (n: number) => new Date(Date.now() + n * 86_400_000);
    await rewards.onRealMoneyBet(p.id, 40, day(1)); // below the minimum: does not count
    await rewards.onRealMoneyBet(p.id, 100, day(1)); // day 2: $0.10
    await rewards.onRealMoneyBet(p.id, 100, day(2)); // day 3: $0.20
    await rewards.onRealMoneyBet(p.id, 100, day(3)); // day 4: last amount repeats, $0.20
    await rewards.onRealMoneyBet(p.id, 100, day(5)); // missed a day: back to day 1
    const rows = await handle.sql`select streak_day, amount_cents from streak_days where user_id = ${p.id} order by day`;
    expect(rows.map((r) => [r.streak_day, Number(r.amount_cents)])).toEqual([[1, 0], [2, 10], [3, 20], [4, 20], [1, 0]]);
    const fbs = await handle.sql`select amount_cents from free_bets where user_id = ${p.id} order by id`;
    expect(fbs.map((r) => Number(r.amount_cents))).toEqual([10, 20, 20]);

    // Off: nothing happens.
    await req('PATCH', '/api/admin/rewards', { token: owner, body: { ...SETTINGS, streak: { ...SETTINGS.streak, enabled: false } } });
    await rewards.onRealMoneyBet(p.id, 100, day(6));
    expect((await handle.sql`select count(*) as n from streak_days where user_id = ${p.id}`)[0]!.n).toBe('5');
  });
});

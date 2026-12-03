import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemorySender, SMS_SENDER } from '../src/sms/sms';
import { hashPassword } from '../src/common/password';
import { SettingsService } from '../src/settings/settings.module';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let sms: MemorySender;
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
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', SMS_PROVIDER: 'memory', SMS_MAX_PER_IP_PER_HOUR: '100000', LIVE_BET_DELAY_SECONDS: '0.2' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  sms = app.get(SMS_SENDER);
  betting = app.get(BettingService);
  settingsSvc = app.get(SettingsService);
  wallet = app.get(WalletService);
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents,
    phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  sms.outbox.length = 0;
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

describe('one losing match refund', () => {
  it('the policy example: total odds 100.00, only the 2.00 match lost → $2.00 once all matches are over', async () => {
    const [a, b, c] = await matches([5, 10, 2]);
    const p = await player('+263771200001');
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: a!.home.id, odds: 5 }, { selectionId: b!.home.id, odds: 10 }, { selectionId: c!.home.id, odds: 2 }], 1)).json();
    expect(t.totalOdds).toBe(100);
    const start = await balance(p.id);

    // The 2.00 match is lost first: the ticket is lost, but the refund waits for the other matches.
    await finish(c!.eventId, 0, 1);
    expect(await ticket(p.token, t.id)).toMatchObject({ status: 'lost', refundCents: null });
    await finish(a!.eventId, 2, 0);
    expect((await ticket(p.token, t.id)).refundCents).toBeNull();
    await finish(b!.eventId, 3, 1);

    const done = await ticket(p.token, t.id);
    expect(done).toMatchObject({ status: 'lost', refundCents: 200 });
    expect((await balance(p.id)) - start).toBe(200); // not multiplied by the $1 stake
    const [tx] = await handle.sql`select kind, description from ledger_transactions where reference = ${`oneloss:ticket:${t.id}`}`;
    expect(tx).toMatchObject({ kind: 'refund' });
    expect(tx!.description).toContain('odds 100.00, lost at 2.00');
    const [n] = await handle.sql`select title, body from notifications where user_id = ${p.id} and kind = 'ticket_refund'`;
    expect(n!.body).toContain('$2.00 has been added to your balance');

    // Never paid twice.
    await betting.settlePending();
    expect(await betting.applyOneLossRefund(t.id)).toBeNull();
    expect((await balance(p.id)) - start).toBe(200);
  });

  it('no refund with two losing matches, odds of 25.00 or less, a stake under $1, or the switch off', async () => {
    const p = await player('+263771200002');
    await deposit(p.id, 20);
    const go = async (odds: [number, number, number], scores: [number, number][], stake = 1) => {
      const ms = await matches(odds);
      const t = (await place(p.token, ms.map((m, i) => ({ selectionId: m.home.id, odds: odds[i]! })), stake)).json();
      for (let i = 0; i < 3; i++) await finish(ms[i]!.eventId, scores[i]![0], scores[i]![1]);
      return ticket(p.token, t.id);
    };
    // two lost
    expect(await go([5, 10, 2], [[0, 1], [0, 1], [1, 0]])).toMatchObject({ status: 'lost', refundCents: null });
    // 2 × 3 × 4 = 24.00
    expect(await go([2, 3, 4], [[1, 0], [1, 0], [0, 1]])).toMatchObject({ status: 'lost', refundCents: null });
    // $0.50 stake
    expect(await go([5, 10, 2], [[1, 0], [1, 0], [0, 1]], 0.5)).toMatchObject({ status: 'lost', refundCents: null });
    // switched off in the admin panel
    expect((await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { oneLossRefundEnabled: false } })).statusCode).toBe(200);
    expect(await go([5, 10, 2], [[1, 0], [1, 0], [0, 1]])).toMatchObject({ status: 'lost', refundCents: null });
  });

  it('a void match counts as 1.00', async () => {
    const [a, b, c] = await matches([5, 10, 2]);
    const p = await player('+263771200003');
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: a!.home.id, odds: 5 }, { selectionId: b!.home.id, odds: 10 }, { selectionId: c!.home.id, odds: 2 }], 1)).json();
    await handle.sql`update events set status = 'cancelled' where id = ${a!.eventId}`; // 5.00 void → total 20.00
    await finish(b!.eventId, 1, 0);
    await finish(c!.eventId, 0, 0);
    expect(await ticket(p.token, t.id)).toMatchObject({ status: 'lost', refundCents: null });
  });

  it('the largest refund is $3.00 by default, and staff see every refund in the report', async () => {
    expect(settingsSvc.betting.oneLossMaxRefundCents).toBe(300);
    const [a, b, c] = await matches([10, 30, 2]);
    const p = await player('+263771200006');
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: a!.home.id, odds: 10 }, { selectionId: b!.home.id, odds: 30 }, { selectionId: c!.home.id, odds: 2 }], 1)).json();
    await finish(a!.eventId, 1, 0);
    await finish(b!.eventId, 1, 0);
    await finish(c!.eventId, 0, 1); // 600 ÷ 25 ÷ 2 = $12.00 → capped at $3.00
    expect(await ticket(p.token, t.id)).toMatchObject({ status: 'lost', refundCents: 300 });

    const r = await req('GET', '/api/admin/tickets/one-loss-refunds', { token: adminToken });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ allTime: { count: 1, totalCents: 300 }, last7Days: { count: 1, totalCents: 300 } });
    expect(r.json().data[0]).toMatchObject({ id: t.id, userId: p.id, phone: '+263771200006', stakeCents: 100, totalOdds: 600, refundCents: 300 });
    expect((await req('GET', '/api/admin/tickets/one-loss-refunds', { token: p.token })).statusCode).toBe(401);
  });

  it('staff change the threshold, divisor, minimum stake and largest refund', async () => {
    const r = await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { oneLossMinOdds: 50, oneLossDivisor: 10, oneLossMinStakeUsd: 0, oneLossMaxRefundUsd: 3 } });
    expect(r.statusCode).toBe(200);
    expect(r.json().betting).toMatchObject({ oneLossMinOddsMilli: 50_000, oneLossDivisorMilli: 10_000, oneLossMinStakeCents: 0, oneLossMaxRefundCents: 300 });
    await settingsSvc.refresh();
    const [a, b, c] = await matches([5, 10, 2]);
    const p = await player('+263771200004');
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: a!.home.id, odds: 5 }, { selectionId: b!.home.id, odds: 10 }, { selectionId: c!.home.id, odds: 2 }], 0.5)).json();
    await finish(a!.eventId, 1, 0);
    await finish(b!.eventId, 1, 0);
    await finish(c!.eventId, 0, 2);
    // 100 ÷ 10 ÷ 2 = $5.00, capped at $3.00; any stake qualifies now
    expect(await ticket(p.token, t.id)).toMatchObject({ refundCents: 300 });
    const rules = (await req('GET', '/api/v1/rules')).json();
    expect(JSON.stringify(rules)).toContain('total odds above 50.00');
  });
});

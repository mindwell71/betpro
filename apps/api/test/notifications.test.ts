import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemorySender, SMS_SENDER } from '../src/sms/sms';
import { hashPassword } from '../src/common/password';
import { MemoryPushSender, PUSH_SENDER } from '../src/notifications/push';
import { NotificationsService } from '../src/notifications/notifications.service';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let sms: MemorySender;
let adminToken: string;
let betting: BettingService;
let push: MemoryPushSender;
let notes: NotificationsService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, opts: { token?: string; body?: unknown } = {}) =>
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
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', SMS_PROVIDER: 'memory', SMS_MAX_PER_IP_PER_HOUR: '100000', PUSH_PROVIDER: 'memory' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  sms = app.get(SMS_SENDER);
  betting = app.get(BettingService);
  push = app.get(PUSH_SENDER);
  notes = app.get(NotificationsService);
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
  push.sent.length = 0;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

const FCM = (id: string) => `https://fcm.googleapis.com/fcm/send/${id}`;
const KEYS = { p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22) };
const subscribe = (token: string, endpoint: string) => req('POST', '/api/v1/push/subscribe', { token, body: { endpoint, keys: KEYS } });
const settlePushes = async () => {
  // Pushes are sent in the background; wait for every pending delivery.
  for (let i = 0; i < 50; i++) {
    const [r] = await handle.sql`select count(*)::int as n from notifications where push_requested and push_sent + push_failed = 0`;
    if (!r || r.n === 0) return;
    await new Promise((res) => setTimeout(res, 20));
  }
};

describe('push subscriptions', () => {
  it('publishes the public key and accepts only real push services', async () => {
    expect((await req('GET', '/api/v1/push/config')).json()).toMatchObject({ enabled: true, publicKey: expect.stringMatching(/^B/) });
    const p = await player('+263771200001');
    expect((await subscribe(p.token, FCM('abc'))).json()).toMatchObject({ ok: true, devices: 1 });
    expect((await subscribe(p.token, 'https://web.push.apple.com/QGuQyavXutnMH')).statusCode).toBe(200);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://169.254.169.254/latest', 'https://localhost:4000/api', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.example/x', 'javascript:alert(1)']) {
      expect((await subscribe(p.token, bad)).statusCode, bad).toBe(400);
    }
    expect((await req('POST', '/api/v1/push/subscribe', { body: { endpoint: FCM('x'), keys: KEYS } })).statusCode).toBe(401);
  });

  it('a device that another player logs in on moves to them; unsubscribe removes it', async () => {
    const a = await player('+263771200001');
    const b = await player('+263771200002');
    await subscribe(a.token, FCM('shared'));
    await subscribe(b.token, FCM('shared'));
    const rows = await handle.sql`select user_id from push_subscriptions`;
    expect(rows.map((r) => r.user_id)).toEqual([b.id]);
    await req('POST', '/api/v1/push/unsubscribe', { token: b.token, body: { endpoint: FCM('shared') } });
    expect((await handle.sql`select count(*)::int as n from push_subscriptions`)[0]!.n).toBe(0);
  });
});

describe('broadcast notifications', () => {
  it('staff send to every player: listed, unread badge, push to every device, expired devices removed', async () => {
    const a = await player('+263771200001');
    const b = await player('+263771200002');
    await subscribe(a.token, FCM('a1'));
    await subscribe(a.token, FCM('a2'));
    await subscribe(b.token, FCM('b-gone'));
    const r = await req('POST', '/api/admin/notifications', { token: adminToken, body: { title: 'Big Friday is on', body: 'Bet $10 today and get a $3 free bet.', url: '/promotions' } });
    expect(r.statusCode).toBe(201);
    await settlePushes();
    expect(push.sent.map((s) => s.endpoint).sort()).toEqual([FCM('a1'), FCM('a2')]);
    expect(push.sent[0]!.payload).toMatchObject({ title: 'Big Friday is on', url: '/promotions' });
    expect((await handle.sql`select endpoint from push_subscriptions order by id`).map((x) => x.endpoint)).toEqual([FCM('a1'), FCM('a2')]);

    for (const p of [a, b]) {
      expect((await req('GET', '/api/v1/notifications/unread', { token: p.token })).json().unread).toBe(1);
      const list = (await req('GET', '/api/v1/notifications', { token: p.token })).json();
      expect(list.data[0]).toMatchObject({ title: 'Big Friday is on', url: '/promotions', unread: true });
    }
    await req('POST', '/api/v1/notifications/read', { token: a.token });
    expect((await req('GET', '/api/v1/notifications/unread', { token: a.token })).json().unread).toBe(0);
    expect((await req('GET', '/api/v1/notifications/unread', { token: b.token })).json().unread).toBe(1);

    const admin = (await req('GET', '/api/admin/notifications', { token: adminToken })).json();
    expect(admin).toMatchObject({ pushEnabled: true, devices: 2, playersWithPush: 1 });
    expect(admin.data[0]).toMatchObject({ title: 'Big Friday is on', pushSent: 2, pushFailed: 1 });
    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data;
    expect(audit.some((x: { action: string }) => x.action === 'notification.broadcast')).toBe(true);
  });

  it('refuses links outside the site and needs write access', async () => {
    for (const url of ['https://evil.example', '//evil.example', 'javascript:alert(1)']) {
      expect((await req('POST', '/api/admin/notifications', { token: adminToken, body: { title: 'Hi', body: 'There', url } })).statusCode, url).toBe(400);
    }
    await handle.db.insert(adminUsers).values({ email: 'view@example.com', passwordHash: await hashPassword('view-pass-123456'), role: 'viewer' });
    const viewer = (await req('POST', '/api/admin/auth/login', { body: { email: 'view@example.com', password: 'view-pass-123456' } })).json().token;
    expect((await req('POST', '/api/admin/notifications', { token: viewer, body: { title: 'Hi', body: 'There' } })).statusCode).toBe(403);
  });

  it("players don't see each other's personal notifications", async () => {
    const a = await player('+263771200001');
    const b = await player('+263771200002');
    await notes.notifyUser(a.id, 'test', 'For A only', 'Private', '/wallet');
    expect((await req('GET', '/api/v1/notifications', { token: a.token })).json().total).toBe(1);
    expect((await req('GET', '/api/v1/notifications', { token: b.token })).json().total).toBe(0);
  });
});

describe('personal notifications', () => {
  it('deposits, winning tickets and bonuses notify the player', async () => {
    await promo({ type: 'deposit', name: 'Welcome', active: true, rules: { reward: 'cash', firstDepositOnly: true, percentBp: 1000, maxBonusCents: 500 } });
    const p = await player('+263771200001');
    await subscribe(p.token, FCM('p1'));
    await deposit(p.id, 20);
    const m = await match();
    await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: [{ selectionId: m.home.id, odds: 3 }], stake: 10, clientRequestId: rid() } });
    await finish(m.eventId, 1, 0);
    await settlePushes();
    const titles = (await req('GET', '/api/v1/notifications', { token: p.token })).json().data.map((n: { title: string }) => n.title);
    expect(titles).toEqual(expect.arrayContaining(['Deposit received', 'You received a bonus', expect.stringMatching(/^Ticket #\d+ won!$/)]));
    expect(push.sent.some((s) => /won!/.test(s.payload.title) && s.payload.body.startsWith('$22.00'))).toBe(true);
  });
});

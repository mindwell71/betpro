import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemorySender, SMS_SENDER } from '../src/sms/sms';
import { hashPassword } from '../src/common/password';
import { SecretsService } from '../src/secrets/secrets.service';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let sms: MemorySender;
let adminToken: string;
let betting: BettingService;
let secrets: SecretsService;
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
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', SMS_PROVIDER: 'memory', SMS_MAX_PER_IP_PER_HOUR: '100000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  sms = app.get(SMS_SENDER);
  betting = app.get(BettingService);
  secrets = app.get(SecretsService);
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
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'owner' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

const put = (values: Record<string, string | null>, token = adminToken) => req('PUT', '/api/admin/integrations', { token, body: { values } });
const keyRow = (d: { keys: { name: string }[] }, name: string) => d.keys.find((k) => k.name === name) as Record<string, unknown>;

afterEach(() => vi.unstubAllGlobals());

describe('keys entered in the admin panel', () => {
  it('only the owner can change keys; everyone on the team sees what is set, never secret values', async () => {
    const r = await put({ API_FOOTBALL_KEY: 'abcdef0123456789abcdef0123456789' });
    expect(r.statusCode).toBe(200);
    const row = keyRow(r.json(), 'API_FOOTBALL_KEY');
    expect(row).toMatchObject({ set: true, source: 'panel', value: null, hint: '…6789', secret: true });
    expect(JSON.stringify(r.json())).not.toContain('abcdef0123456789abcdef0123456789');
    expect(r.json().status.sports.ready).toBe(true);

    // Stored encrypted, not in plain text.
    const [stored] = await handle.sql`select ciphertext from app_secrets where name = 'API_FOOTBALL_KEY'`;
    expect(stored!.ciphertext).toMatch(/^v1\./);
    expect(stored!.ciphertext).not.toContain('abcdef0123');
    expect(secrets.get('API_FOOTBALL_KEY')).toBe('abcdef0123456789abcdef0123456789');

    await handle.db.insert(adminUsers).values({ email: 'staff@example.com', passwordHash: await hashPassword('staff-pass-123456'), role: 'admin' });
    const staff = (await req('POST', '/api/admin/auth/login', { body: { email: 'staff@example.com', password: 'staff-pass-123456' } })).json().token;
    expect((await req('GET', '/api/admin/integrations', { token: staff })).statusCode).toBe(200);
    expect((await put({ API_FOOTBALL_KEY: null }, staff)).statusCode).toBe(403);

    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data;
    const entry = audit.find((a: { action: string }) => a.action === 'integrations.update');
    expect(entry.details).toEqual({ saved: ['API_FOOTBALL_KEY'], removed: [] });
    expect(JSON.stringify(audit)).not.toContain('abcdef0123');
  });

  it('checks formats and refuses unknown keys', async () => {
    expect((await put({ API_FOOTBALL_KEY: 'short' })).json().message).toMatch(/20 to 64/);
    expect((await put({ TWILIO_ACCOUNT_SID: 'XX123' })).statusCode).toBe(400);
    expect((await put({ SMS_PROVIDER: 'carrier-pigeon' })).statusCode).toBe(400);
    expect((await put({ DATABASE_URL: 'postgres://evil' })).statusCode).toBe(400);
    expect((await put({ VAPID_SUBJECT: 'not-a-contact' })).statusCode).toBe(400);
  });

  it('a removed panel key falls back to nothing (or the environment value)', async () => {
    await put({ API_FOOTBALL_KEY: 'abcdef0123456789abcdef0123456789' });
    const r = await put({ API_FOOTBALL_KEY: null });
    expect(keyRow(r.json(), 'API_FOOTBALL_KEY')).toMatchObject({ set: false, source: 'none' });
    expect(r.json().status.sports.ready).toBe(false);
  });

  it('the API-Football check uses the saved key', async () => {
    expect((await req('POST', '/api/admin/integrations/test/sports', { token: adminToken })).json()).toMatchObject({ ok: false, message: /key first/ });
    const fetchMock = vi.fn(async (url: URL, init: RequestInit) => {
      expect(String(url)).toBe('https://v3.football.api-sports.io/status');
      expect((init.headers as Record<string, string>)['x-apisports-key']).toBe('fedcba9876543210fedcba9876543210');
      return new Response(JSON.stringify({ errors: [], results: 1, paging: { current: 1, total: 1 }, response: { subscription: { plan: 'Mega', end: '2027-01-01T00:00:00+00:00', active: true }, requests: { current: 1234, limit_day: 75000 } } }), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    await put({ API_FOOTBALL_KEY: 'fedcba9876543210fedcba9876543210' });
    // The client is created on first use after the key changes, so it picks up this fetch.
    const r = (await req('POST', '/api/admin/integrations/test/sports', { token: adminToken })).json();
    expect(r).toEqual({ ok: true, plan: 'Mega', active: true, endsAt: '2027-01-01T00:00:00+00:00', requestsToday: 1234, dailyLimit: 75000 });
  });

  it('push keys: a contact is needed, keys are generated, replacing them needs confirmation and resets devices', async () => {
    expect((await req('POST', '/api/admin/integrations/push/generate', { token: adminToken, body: {} })).json().reason).toBe('no_subject');
    const g = await req('POST', '/api/admin/integrations/push/generate', { token: adminToken, body: { subject: 'mailto:ops@example.com' } });
    expect(g.statusCode).toBe(200);
    expect(g.json().status.push.ready).toBe(true);
    expect((await req('GET', '/api/v1/push/config')).json()).toEqual({ enabled: true, publicKey: g.json().publicKey });
    expect(keyRow(g.json(), 'VAPID_PRIVATE_KEY')).toMatchObject({ set: true, value: null });

    const p = await player('+263771200001');
    await req('POST', '/api/v1/push/subscribe', { token: p.token, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22) } } });
    expect((await req('POST', '/api/admin/integrations/push/generate', { token: adminToken, body: {} })).json().reason).toBe('keys_exist');
    const again = await req('POST', '/api/admin/integrations/push/generate', { token: adminToken, body: { replace: true } });
    expect(again.json().publicKey).not.toBe(g.json().publicKey);
    expect((await handle.sql`select count(*)::int as n from push_subscriptions`)[0]!.n).toBe(0);
  });
});

describe('SMS keys from the admin panel', () => {
  it('sends codes through the provider entered in the panel, without a restart', async () => {
    // A separate app without the in-memory test sender, like production.
    const real = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', SMS_MAX_PER_IP_PER_HOUR: '100000' }));
    await real.init();
    await real.getHttpAdapter().getInstance().ready();
    try {
      const sms = real.get(SMS_SENDER);
      expect(sms.name).toBe('log'); // development fallback while nothing is set
      await put({ SMS_PROVIDER: 'africastalking', AT_USERNAME: 'betpro', AT_API_KEY: 'atsk_' + '0123456789abcdef'.repeat(5), SMS_BRAND: 'BetProStar' });
      await real.get(SecretsService).refresh(); // the other app reads within 15 s; force it here
      const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
        expect((init.headers as Record<string, string>).apiKey).toBe('atsk_' + '0123456789abcdef'.repeat(5));
        return new Response(JSON.stringify({ SMSMessageData: { Recipients: [{ status: 'Success', statusCode: 101 }] } }), { headers: { 'content-type': 'application/json' } });
      });
      vi.stubGlobal('fetch', fetchMock);
      expect(sms.name).toBe('africastalking');
      const reg = await real.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { phone: '+263771200005', password: 'goodpass123', acceptTerms: true, fullName: 'Rudo Banda' } });
      expect(reg.statusCode).toBeLessThan(300);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const sent = new URLSearchParams(String(fetchMock.mock.calls[0]![1].body));
      expect(sent.get('message')).toMatch(/^\d{6} is your BetProStar verification code/);

      const test = await real.inject({ method: 'POST', url: '/api/admin/integrations/test/sms', payload: { phone: '0771200006' }, headers: { authorization: `Bearer ${adminToken}` } });
      expect(test.json()).toEqual({ ok: true, provider: 'africastalking' });
    } finally {
      await real.close();
    }
  });

  it("accepts Africa's Talking delivery reports and incoming messages at the callback URLs", async () => {
    const form = { 'content-type': 'application/x-www-form-urlencoded' };
    const ok = await app.inject({ method: 'POST', url: '/api/v1/sms/africastalking/delivery', headers: form, payload: 'id=ATXid_1&status=Success&phoneNumber=%2B263771200005&networkCode=64804&retryCount=0' });
    expect(ok.statusCode).toBe(200);
    const failed = await app.inject({ method: 'POST', url: '/api/v1/sms/africastalking/delivery', headers: form, payload: 'id=ATXid_2&status=Failed&phoneNumber=%2B263771200005&failureReason=InsufficientCredit' });
    expect(failed.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/sms/africastalking/incoming', headers: form, payload: 'from=%2B263771200005&text=hi' })).statusCode).toBe(200);
  });

  it('keys saved under another AUTH_SECRET cannot be read (and are reported as unreadable)', async () => {
    await put({ API_FOOTBALL_KEY: 'abcdef0123456789abcdef0123456789' });
    const other = new SecretsService(handle, loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, AUTH_SECRET: 'a-different-secret-'.padEnd(40, 'z') }));
    await other.refresh();
    expect(other.get('API_FOOTBALL_KEY')).toBeUndefined();
    expect(other.overview().find((k) => k.name === 'API_FOOTBALL_KEY')).toMatchObject({ unreadable: true, set: false });
  });
});

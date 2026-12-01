import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemorySender, SMS_SENDER } from '../src/sms/sms';
import { hashPassword } from '../src/common/password';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
const PHONE = '0712 345 678';
const E164 = '+254712345678';
const PASSWORD = 'goodpass123';

let app: NestFastifyApplication;
let handle: DbHandle;
let sms: MemorySender;

const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: `/api/v1${url}`, payload: payload as object, headers });
const lastCode = () => /(\d{6})/.exec(sms.outbox.at(-1)!.text)![1]!;
/** Pretend the 60-second resend cool-down has passed. */
const skipCooldown = () => handle.sql`update phone_codes set created_at = created_at - interval '2 minutes'`;

async function registerAndVerify(phone = PHONE) {
  await post('/auth/register', { phone, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
  const res = await post('/auth/verify-phone', { phone: E164, code: lastCode() });
  expect(res.statusCode).toBe(200);
  return res.json().token as string;
}

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 2 });
  await runMigrations(handle.db);
  app = await createApp(
    loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '10000', SMS_PROVIDER: 'memory', SMS_MAX_PER_IP_PER_HOUR: '1000' }),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  sms = app.get(SMS_SENDER);
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents, phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  sms.outbox.length = 0;
  sms.fail = false;
});

describe('registration with phone + password', () => {
  it('creates a pending account and automatically texts a 6-digit code', async () => {
    const res = await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ phone: E164, maskedPhone: '+254 ••• ••• 678', resendAfter: 60 });
    expect(sms.outbox).toHaveLength(1);
    expect(sms.outbox[0]!.to).toBe(E164);
    expect(sms.outbox[0]!.text).toMatch(/^\d{6} is your BetProStar verification code/);
    const [u] = await handle.sql`select status, password_hash from users`;
    expect(u!.status).toBe('pending');
    expect(u!.password_hash).toMatch(/^scrypt\$32768\$/);
  });

  it('stores only a keyed hash of the code', async () => {
    await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
    const [row] = await handle.sql`select code_hash from phone_codes`;
    expect(row!.code_hash).not.toContain(lastCode());
    expect(row!.code_hash).toHaveLength(64);
  });

  it('verifying the code activates the account and signs the player in', async () => {
    const token = await registerAndVerify();
    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${token}` } });
    expect(me.json()).toMatchObject({ phone: E164, countryCode: 'KE', status: 'active' });
  });

  it('requires a real full name at registration and stores it tidied', async () => {
    expect((await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true })).statusCode).toBe(400);
    expect((await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: '<b>x</b>' })).statusCode).toBe(400);
    expect((await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: '  Rudo   Chikwanha ' })).statusCode).toBe(201);
    expect((await handle.sql`select full_name from users`)[0]!.full_name).toBe('Rudo Chikwanha');
  });

  it('players cannot change their name after registering', async () => {
    const token = await registerAndVerify();
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/me', payload: { fullName: 'Someone Else' }, headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(404);
  });

  it('rejects bad input: invalid phone, landline, weak password, no 18+ confirmation', async () => {
    expect((await post('/auth/register', { phone: '12345', country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' })).json().reason).toBe('invalid_phone');
    expect((await post('/auth/register', { phone: '+442079460958', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' })).json().reason).toBe('invalid_phone');
    expect((await post('/auth/register', { phone: PHONE, country: 'KE', password: 'short', acceptTerms: true, fullName: 'Test Player' })).statusCode).toBe(400);
    expect((await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: false })).statusCode).toBe(400);
    expect(sms.outbox).toHaveLength(0);
  });

  it('refuses a number that is already registered', async () => {
    await registerAndVerify();
    const res = await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
    expect(res.statusCode).toBe(409);
    expect(res.json().reason).toBe('phone_taken');
  });

  it('wrong codes count down and lock the code after 5 tries', async () => {
    await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
    const good = lastCode();
    const bad = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect((await post('/auth/verify-phone', { phone: E164, code: bad })).json().reason).toBe('code_invalid');
    expect((await post('/auth/verify-phone', { phone: E164, code: bad })).json().reason).toBe('code_too_many_attempts');
    expect((await post('/auth/verify-phone', { phone: E164, code: good })).json().reason).toBe('code_too_many_attempts');
  });

  it('expired codes do not work', async () => {
    await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
    await handle.sql`update phone_codes set expires_at = now() - interval '1 second'`;
    expect((await post('/auth/verify-phone', { phone: E164, code: lastCode() })).json().reason).toBe('code_expired');
  });

  it('a code works only once, and resending replaces the old code', async () => {
    await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
    const first = lastCode();
    expect((await post('/auth/resend-code', { phone: E164, purpose: 'verify_phone' })).statusCode).toBe(429); // cool-down
    await skipCooldown();
    expect((await post('/auth/resend-code', { phone: E164, purpose: 'verify_phone' })).statusCode).toBe(200);
    const second = lastCode();
    if (first !== second) expect((await post('/auth/verify-phone', { phone: E164, code: first })).statusCode).toBe(400);
    expect((await post('/auth/verify-phone', { phone: E164, code: second })).statusCode).toBe(200);
    expect((await post('/auth/verify-phone', { phone: E164, code: second })).statusCode).toBe(400);
  });

  it('limits codes per number to 5 an hour', async () => {
    await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
    for (let i = 0; i < 4; i++) {
      await skipCooldown();
      expect((await post('/auth/resend-code', { phone: E164, purpose: 'verify_phone' })).statusCode).toBe(200);
    }
    await skipCooldown();
    const res = await post('/auth/resend-code', { phone: E164, purpose: 'verify_phone' });
    expect(res.statusCode).toBe(429);
    expect(sms.outbox).toHaveLength(5);
  });

  it('if the SMS provider fails, the player is told and no unusable code is left behind', async () => {
    sms.fail = true;
    const res = await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
    expect(res.statusCode).toBe(503);
    expect(res.json().reason).toBe('sms_failed');
    expect(await handle.sql`select 1 from phone_codes`).toHaveLength(0);
    sms.fail = false;
    expect((await post('/auth/resend-code', { phone: E164, purpose: 'verify_phone' })).statusCode).toBe(200);
  });
});

describe('login with phone + password', () => {
  it('logs in with local or international format', async () => {
    await registerAndVerify();
    expect((await post('/auth/login', { phone: PHONE, country: 'KE', password: PASSWORD })).statusCode).toBe(200);
    expect((await post('/auth/login', { phone: '+254 712 345 678', password: PASSWORD })).statusCode).toBe(200);
  });

  it('same error for wrong password and unknown number; locks after 5 failures', async () => {
    await registerAndVerify();
    const unknown = await post('/auth/login', { phone: '+254799999999', password: PASSWORD });
    const wrong = await post('/auth/login', { phone: E164, password: 'nope12345' });
    expect(unknown.json().message).toBe(wrong.json().message);
    for (let i = 0; i < 3; i++) await post('/auth/login', { phone: E164, password: 'nope12345' });
    expect((await post('/auth/login', { phone: E164, password: 'nope12345' })).json().reason).toBe('locked');
    expect((await post('/auth/login', { phone: E164, password: PASSWORD })).json().reason).toBe('locked');
  });

  it('unverified account with the right password gets a new code automatically', async () => {
    await post('/auth/register', { phone: PHONE, country: 'KE', password: PASSWORD, acceptTerms: true, fullName: 'Test Player' });
    await skipCooldown();
    const res = await post('/auth/login', { phone: E164, password: PASSWORD });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ reason: 'unverified', phone: E164 });
    expect(sms.outbox).toHaveLength(2);
  });

  it('logout ends the session', async () => {
    const token = await registerAndVerify();
    expect((await post('/auth/logout', {}, { authorization: `Bearer ${token}` })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
  });
});

describe('forgot password', () => {
  it('texts a reset code, sets the new password and signs out old sessions', async () => {
    const oldToken = await registerAndVerify();
    await skipCooldown();
    const res = await post('/auth/forgot-password', { phone: PHONE, country: 'KE' });
    expect(res.json().maskedPhone).toBe('+254 ••• ••• 678');
    expect(sms.outbox.at(-1)!.text).toMatch(/password reset code/);
    const reset = await post('/auth/reset-password', { phone: E164, code: lastCode(), password: 'brandnew456' });
    expect(reset.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${oldToken}` } })).statusCode).toBe(401);
    expect((await post('/auth/login', { phone: E164, password: 'brandnew456' })).statusCode).toBe(200);
  });

  it('does not reveal whether a number is registered', async () => {
    const res = await post('/auth/forgot-password', { phone: '+254799999999' });
    expect(res.statusCode).toBe(200);
    expect(sms.outbox).toHaveLength(0);
  });
});

describe('admin player management', () => {
  it('lists players and suspending one signs them out and blocks login', async () => {
    const token = await registerAndVerify();
    await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
    const adminToken = (await app.inject({ method: 'POST', url: '/api/admin/auth/login', payload: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
    const h = { authorization: `Bearer ${adminToken}` };

    const list = (await app.inject({ method: 'GET', url: '/api/admin/players?search=712345', headers: h })).json();
    expect(list.total).toBe(1);
    expect(list.data[0]).toMatchObject({ phone: E164, status: 'active' });

    const id = list.data[0].id;
    expect((await app.inject({ method: 'PATCH', url: `/api/admin/players/${id}`, headers: h, payload: { status: 'suspended', reason: 'test' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await post('/auth/login', { phone: E164, password: PASSWORD })).json().reason).toBe('suspended');

    await app.inject({ method: 'PATCH', url: `/api/admin/players/${id}`, headers: h, payload: { status: 'active' } });
    expect((await post('/auth/login', { phone: E164, password: PASSWORD })).statusCode).toBe(200);
    const audit = (await app.inject({ method: 'GET', url: '/api/admin/audit', headers: h })).json();
    expect(audit.data.map((r: { action: string }) => r.action)).toContain('player.suspend');
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemorySender, SMS_SENDER } from '../src/sms/sms';
import { hashPassword } from '../src/common/password';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let sms: MemorySender;
let adminToken: string;

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown; ip?: string } = {}) =>
  app.inject({
    method,
    url,
    payload: opts.body as object,
    headers: { ...(opts.token && { authorization: `Bearer ${opts.token}` }) },
    remoteAddress: opts.ip ?? '127.0.0.1',
  });

/** Registers + verifies a player and returns their session token. */
async function player(phone: string, referralCode?: string) {
  await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } });
  const code = /(\d{6})/.exec(sms.outbox.at(-1)!.text)![1];
  const res = await req('POST', '/api/v1/auth/verify-phone', { body: { phone, code } });
  expect(res.statusCode).toBe(200);
  return res.json().token as string;
}

async function makeAgent(phone: string, name: string, code?: string) {
  const token = await player(phone);
  const res = await req('POST', '/api/admin/agents', { token: adminToken, body: { phone, displayName: name, code, commissionBasis: 'net_revenue', commissionRate: 30 } });
  expect(res.statusCode).toBe(201);
  return { token, agent: res.json() };
}

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 2 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '10000', SMS_PROVIDER: 'memory', SMS_MAX_PER_IP_PER_HOUR: '10000', TRUST_PROXY: 'false' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  sms = app.get(SMS_SENDER);
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate referral_clicks, agents, phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  sms.outbox.length = 0;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

describe('admin creates agents', () => {
  it('promotes a verified player, generating a referral code, and audits it', async () => {
    const { agent } = await makeAgent('+263771000001', 'Tendai Moyo');
    expect(agent.code).toMatch(/^TENDAIMO\d{2,3}$/);
    expect(agent.commissionRateBp).toBe(3000);
    const list = (await req('GET', '/api/admin/agents', { token: adminToken })).json().data;
    expect(list[0]).toMatchObject({ displayName: 'Tendai Moyo', phone: '+263771000001', clicks: 0, signups: 0 });
    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data;
    expect(audit[0].action).toBe('agent.create');
  });

  it('refuses unknown numbers, duplicate agents and taken codes', async () => {
    expect((await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771999999', displayName: 'X Y', commissionBasis: 'deposits', commissionRate: 5 } })).json().reason).toBe('no_player');
    await makeAgent('+263771000001', 'Agent One', 'ONE');
    expect((await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771000001', displayName: 'Again', commissionBasis: 'deposits', commissionRate: 5 } })).json().reason).toBe('already_agent');
    await player('+263771000002');
    expect((await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771000002', displayName: 'Two', code: 'one', commissionBasis: 'deposits', commissionRate: 5 } })).json().reason).toBe('code_taken');
  });
});

describe('referral links', () => {
  it('counts clicks, ignoring quick repeats from the same visitor', async () => {
    const { token } = await makeAgent('+263771000001', 'Agent One', 'ONE');
    await req('POST', '/api/v1/referrals/click', { body: { code: 'one' }, ip: '10.0.0.1' });
    await req('POST', '/api/v1/referrals/click', { body: { code: 'ONE' }, ip: '10.0.0.1' }); // refresh: ignored
    await req('POST', '/api/v1/referrals/click', { body: { code: 'ONE' }, ip: '10.0.0.2' });
    expect((await req('POST', '/api/v1/referrals/click', { body: { code: 'NOPE' } })).statusCode).toBe(404);
    const stats = (await req('GET', '/api/v1/agent/stats?period=today', { token })).json();
    expect(stats.clicks).toEqual({ value: 2, available: true });
    expect((await handle.sql`select visitor_hash from referral_clicks limit 1`)[0]!.visitor_hash).not.toContain('10.0.0');
  });

  it('players who sign up through the link become the agent’s customers', async () => {
    const { token } = await makeAgent('+263771000001', 'Agent One', 'ONE');
    await player('+263771000010', 'one');
    await player('+263771000011', 'ONE');
    await player('+263771000012'); // no link
    await req('POST', '/api/v1/auth/register', { body: { phone: '+263771000013', password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode: 'ONE' } }); // never verified
    await player('+263771000014', 'bad code!'); // malformed codes never block sign-up

    const stats = (await req('GET', '/api/v1/agent/stats?period=all_time', { token })).json();
    expect(stats.signups.value).toBe(2);
    expect(stats.unverifiedSignups.value).toBe(1);
    expect(stats.deposited).toEqual({ value: 0, available: false });
    expect(stats.ticketsPlayed).toEqual({ value: 0, available: false });

    const customers = (await req('GET', '/api/v1/agent/customers?period=all_time', { token })).json();
    expect(customers.total).toBe(3);
    expect(customers.data[0].maskedPhone).toMatch(/^\+263 ••• ••• \d{3}$/);
    expect(JSON.stringify(customers)).not.toContain('771000010');
  });

  it('a player can never be moved to another agent later', async () => {
    const a = await makeAgent('+263771000001', 'Agent A', 'AAA');
    const b = await makeAgent('+263771000002', 'Agent B', 'BBB');
    await req('POST', '/api/v1/auth/register', { body: { phone: '+263771000010', password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode: 'AAA' } });
    await handle.sql`update phone_codes set created_at = created_at - interval '2 minutes'`;
    await req('POST', '/api/v1/auth/register', { body: { phone: '+263771000010', password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode: 'BBB' } });
    expect((await req('GET', '/api/v1/agent/customers?period=all_time', { token: a.token })).json().total).toBe(1);
    expect((await req('GET', '/api/v1/agent/customers?period=all_time', { token: b.token })).json().total).toBe(0);
  });

  it('suspended agents’ links stop working', async () => {
    const { agent } = await makeAgent('+263771000001', 'Agent One', 'ONE');
    await req('PATCH', `/api/admin/agents/${agent.id}`, { token: adminToken, body: { status: 'suspended' } });
    expect((await req('POST', '/api/v1/referrals/click', { body: { code: 'ONE' } })).statusCode).toBe(404);
  });
});

describe('agent dashboard periods and privacy', () => {
  it('filters by period', async () => {
    const { token, agent } = await makeAgent('+263771000001', 'Agent One', 'ONE');
    await player('+263771000010', 'ONE');
    await player('+263771000011', 'ONE');
    // Move one customer and one click back to last year.
    await handle.sql`update users set created_at = created_at - interval '400 days' where phone = '+263771000011'`;
    await req('POST', '/api/v1/referrals/click', { body: { code: 'ONE' }, ip: '10.0.0.9' });
    await handle.sql`update referral_clicks set created_at = created_at - interval '400 days'`;
    await req('POST', '/api/v1/referrals/click', { body: { code: 'ONE' }, ip: '10.0.0.8' });

    const today = (await req('GET', '/api/v1/agent/stats?period=today', { token })).json();
    expect([today.signups.value, today.clicks.value]).toEqual([1, 1]);
    const all = (await req('GET', '/api/v1/agent/stats?period=all_time', { token })).json();
    expect([all.signups.value, all.clicks.value, all.totalCustomers.value]).toEqual([2, 2, 2]);
    expect((await req('GET', '/api/v1/agent/stats?period=yesterday', { token })).json().signups.value).toBe(0);
    expect(today.period.timeZone).toBe('Africa/Harare');

    const old = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
    const custom = (await req('GET', `/api/v1/agent/stats?period=custom&from=${old}&to=${old}`, { token })).json();
    expect(custom.signups.value + custom.clicks.value).toBeGreaterThanOrEqual(1);
    expect((await req('GET', '/api/v1/agent/stats?period=custom&from=2026-12-10&to=2026-12-01', { token })).json().reason).toBe('invalid_period');
    expect(agent.id).toBeGreaterThan(0);
  });

  it('agents can only open their own customers; players who are not agents get 403', async () => {
    const a = await makeAgent('+263771000001', 'Agent A', 'AAA');
    const b = await makeAgent('+263771000002', 'Agent B', 'BBB');
    await player('+263771000010', 'AAA');
    const id = (await req('GET', '/api/v1/agent/customers?period=all_time', { token: a.token })).json().data[0].id;
    const mine = await req('GET', `/api/v1/agent/customers/${id}`, { token: a.token });
    expect(mine.json()).toMatchObject({ id, tickets: [], ticketsAvailable: false });
    expect((await req('GET', `/api/v1/agent/customers/${id}`, { token: b.token })).statusCode).toBe(404);
    const plain = await player('+263771000020');
    expect((await req('GET', '/api/v1/agent/stats', { token: plain })).statusCode).toBe(403);
    expect((await req('GET', '/api/v1/agent/stats')).statusCode).toBe(401);
  });

  it('customers’ names (entered at registration) show on the agent dashboard', async () => {
    const a = await makeAgent('+263771000001', 'Agent A', 'AAA');
    await req('POST', '/api/v1/auth/register', { body: { phone: '+263771000010', password: 'goodpass123', acceptTerms: true, fullName: 'Rudo Chikwanha', referralCode: 'AAA' } });
    const c = (await req('GET', '/api/v1/agent/customers?period=all_time', { token: a.token })).json().data[0];
    expect(c.name).toBe('Rudo Chikwanha');
    expect((await req('GET', '/api/v1/me', { token: a.token })).json()).toMatchObject({ isAgent: true, fullName: 'Test Player' });
  });
});

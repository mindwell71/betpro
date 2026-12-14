import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let owner: string;
let support: string;

const req = (method: 'GET' | 'POST' | 'PUT', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => {
  if (handle) await handle.sql`delete from app_settings where key = 'maintenance'`;
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`delete from app_settings where key = 'maintenance'`;
  await handle.sql`truncate user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  const pw = await hashPassword('owner-pass-123456');
  await handle.db.insert(adminUsers).values([{ email: 'owner@example.com', passwordHash: pw, role: 'owner' }, { email: 'help@example.com', passwordHash: pw, role: 'viewer' }]);
  owner = (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token;
  support = (await req('POST', '/api/admin/auth/login', { body: { email: 'help@example.com', password: 'owner-pass-123456' } })).json().token;
});

describe('maintenance mode', () => {
  it('blocks the player API while on, keeps staff, payment callbacks and the site status working', async () => {
    const token = (await req('POST', '/api/v1/auth/register', { body: { phone: '+263771955001', password: 'goodpass123', acceptTerms: true, fullName: 'Test Player' } })).json().token as string;
    expect((await req('GET', '/api/v1/site')).json().maintenance).toBeNull();

    // Viewers can look but not switch it on.
    expect((await req('PUT', '/api/admin/maintenance', { token: support, body: { enabled: true } })).statusCode).toBe(403);
    const endsAt = new Date(Date.now() + 2 * 3600_000).toISOString();
    const on = await req('PUT', '/api/admin/maintenance', { token: owner, body: { enabled: true, message: 'Upgrading servers', endsAt } });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json()).toMatchObject({ enabled: true, message: 'Upgrading servers', endsAt });

    expect((await req('GET', '/api/v1/site')).json().maintenance).toEqual({ message: 'Upgrading servers', endsAt });
    const blocked = await req('GET', '/api/v1/wallet', { token });
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json()).toMatchObject({ reason: 'maintenance', message: 'Upgrading servers', endsAt });
    expect((await req('GET', '/api/v1/sports')).statusCode).toBe(503);
    expect((await req('POST', '/api/v1/auth/login', { body: { phone: '+263771955001', password: 'goodpass123' } })).statusCode).toBe(503);
    // Paynow can still report payments (a bad callback is refused for its own reason, not maintenance).
    expect((await req('POST', '/api/v1/payments/paynow/result', { body: {} })).statusCode).not.toBe(503);
    // Staff keep working.
    expect((await req('GET', '/api/admin/maintenance', { token: support })).json().enabled).toBe(true);
    expect((await req('GET', '/api/admin/me', { token: owner })).statusCode).toBe(200);
    expect((await req('GET', '/api/health')).statusCode).toBe(200);

    // Off again: the site is open; an empty message goes back to the default; the audit log has both.
    const off = await req('PUT', '/api/admin/maintenance', { token: owner, body: { enabled: false, message: '' } });
    expect(off.json()).toMatchObject({ enabled: false, endsAt: null });
    expect((await req('GET', '/api/v1/wallet', { token })).statusCode).toBe(200);
    expect((await handle.sql`select action from admin_audit_log where action like 'maintenance.%' order by id`).map((r) => r.action)).toEqual(['maintenance.on', 'maintenance.off']);
  });

  it('refuses a bad end time', async () => {
    expect((await req('PUT', '/api/admin/maintenance', { token: owner, body: { enabled: true, endsAt: 'tomorrow' } })).statusCode).toBe(400);
  });
});

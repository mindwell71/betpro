import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { GeoIpService } from '../src/settings/geo-lock';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let owner: string;
let viewer: string;

// Test addresses: 41.x is "Zimbabwe", 102.x is "South Africa", 8.x cannot be told.
const ZW = '41.57.10.1';
const ZA = '102.130.1.1';
const UNKNOWN = '8.8.8.8';

const req = (method: 'GET' | 'POST' | 'PUT', url: string, opts: { token?: string; body?: unknown; ip?: string } = {}) =>
  app.inject({ method, url, payload: opts.body as object, remoteAddress: opts.ip, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  app.get(GeoIpService).testLookup = (ip) => (ip.startsWith('41.') ? 'ZW' : ip.startsWith('102.') ? 'ZA' : null);
});
afterAll(async () => {
  if (handle) await handle.sql`delete from app_settings where key = 'geo_lock'`;
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`delete from app_settings where key = 'geo_lock'`;
  await handle.sql`truncate admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  const pw = await hashPassword('owner-pass-123456');
  await handle.db.insert(adminUsers).values([{ email: 'owner@example.com', passwordHash: pw, role: 'owner' }, { email: 'view@example.com', passwordHash: pw, role: 'viewer' }]);
  owner = (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token;
  viewer = (await req('POST', '/api/admin/auth/login', { body: { email: 'view@example.com', password: 'owner-pass-123456' } })).json().token;
});

describe('geo lock: BetProStar works only in the countries the owner turns on', () => {
  it('off by default: works everywhere', async () => {
    expect((await req('GET', '/api/v1/sports', { ip: ZA })).statusCode).toBe(200);
    expect((await req('GET', '/api/v1/site', { ip: ZA })).json().geoBlocked).toBeNull();
    expect((await req('GET', '/api/admin/geo-lock', { token: owner, ip: ZW })).json()).toMatchObject({ enabled: false, countries: ['ZW'], allowUnknown: true, yourCountry: 'ZW' });
  });

  it('on: only turned-on countries use the player site; staff, health and the site status keep working', async () => {
    expect((await req('PUT', '/api/admin/geo-lock', { token: viewer, body: { enabled: true, countries: ['ZW'], allowUnknown: false } })).statusCode).toBe(403);
    expect((await req('PUT', '/api/admin/geo-lock', { token: owner, body: { enabled: true, countries: [], allowUnknown: true } })).json().reason).toBe('no_countries');
    const on = await req('PUT', '/api/admin/geo-lock', { token: owner, body: { enabled: true, countries: ['zw', 'ZW', 'XX'], allowUnknown: false } });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json()).toEqual({ enabled: true, countries: ['ZW'], allowUnknown: false });

    expect((await req('GET', '/api/v1/sports', { ip: ZW })).statusCode).toBe(200);
    const blocked = await req('GET', '/api/v1/sports', { ip: ZA });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ reason: 'geo_blocked', country: 'ZA', message: 'BetProStar is not available in your country.' });
    expect((await req('POST', '/api/v1/auth/login', { ip: ZA, body: { phone: '+263771955001', password: 'x' } })).json().reason).toBe('geo_blocked');
    expect((await req('GET', '/api/v1/sports', { ip: UNKNOWN })).statusCode).toBe(403);
    // Our own servers (private addresses) are never blocked.
    expect((await req('GET', '/api/v1/sports', { ip: '10.0.0.5' })).statusCode).toBe(200);
    // The site status tells the website to show "not available in your country".
    expect((await req('GET', '/api/v1/site', { ip: ZA })).json().geoBlocked).toEqual({ country: 'ZA' });
    expect((await req('GET', '/api/v1/site', { ip: ZW })).json().geoBlocked).toBeNull();
    expect((await req('GET', '/api/admin/geo-lock', { token: owner, ip: ZA })).statusCode).toBe(200);

    // Unknown visitors may be let in.
    await req('PUT', '/api/admin/geo-lock', { token: owner, body: { enabled: true, countries: ['ZW', 'ZA'], allowUnknown: true } });
    expect((await req('GET', '/api/v1/sports', { ip: UNKNOWN })).statusCode).toBe(200);
    expect((await req('GET', '/api/v1/sports', { ip: ZA })).statusCode).toBe(200);
    const [log] = await handle.sql`select action from admin_audit_log where action like 'geo_lock.%' order by id desc limit 1`;
    expect(log!.action).toBe('geo_lock.on');
  });
});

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
let admin: string;

const req = (method: 'GET' | 'POST', url: string, opts: { token?: string; body?: unknown; ip?: string } = {}) =>
  app.inject({ method, url, payload: opts.body as object, remoteAddress: opts.ip, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const enquiry = (over: object = {}) => ({ fullName: 'Tendai Moyo', phone: '0771 234 567', email: 'tendai@example.com', kind: 'investor', message: 'I would like to discuss investing in the business.', ...over });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`truncate partner_enquiries, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  const pw = await hashPassword('owner-pass-123456');
  await handle.db.insert(adminUsers).values([{ email: 'owner@example.com', passwordHash: pw, role: 'owner' }, { email: 'ops@example.com', passwordHash: pw, role: 'admin' }]);
  owner = (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token;
  admin = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'owner-pass-123456' } })).json().token;
});

describe('partner enquiries', () => {
  it('anyone can send a request; only the owner sees and handles it', async () => {
    const sent = await req('POST', '/api/v1/partner-enquiries', { body: enquiry(), ip: '10.1.1.1' });
    expect(sent.statusCode, sent.body).toBe(201);

    expect((await req('GET', '/api/admin/partner-enquiries', { token: admin })).statusCode).toBe(403);
    const list = (await req('GET', '/api/admin/partner-enquiries?status=new', { token: owner })).json();
    expect(list.counts).toEqual({ new: 1, contacted: 0, closed: 0 });
    expect(list.data[0]).toMatchObject({ fullName: 'Tendai Moyo', phone: '0771234567', kind: 'investor', status: 'new' });
    expect(list.data[0].ip).toBeUndefined();

    const id = list.data[0].id;
    expect((await req('POST', `/api/admin/partner-enquiries/${id}/status`, { token: admin, body: { status: 'contacted' } })).statusCode).toBe(403);
    expect((await req('POST', `/api/admin/partner-enquiries/${id}/status`, { token: owner, body: { status: 'contacted' } })).statusCode).toBe(200);
    const after = (await req('GET', '/api/admin/partner-enquiries', { token: owner })).json();
    expect(after.counts).toEqual({ new: 0, contacted: 1, closed: 0 });
    const [audit] = await handle.sql`select action from admin_audit_log where action = 'partner_enquiry.status'`;
    expect(audit).toBeTruthy();
  });

  it('checks the form and limits repeated requests', async () => {
    const bad = await req('POST', '/api/v1/partner-enquiries', { body: enquiry({ phone: 'abc', message: 'hi' }), ip: '10.2.2.2' });
    expect(bad.statusCode).toBe(400);
    expect((await req('POST', '/api/v1/partner-enquiries', { body: enquiry({ kind: 'shares' }), ip: '10.2.2.2' })).statusCode).toBe(400);

    for (let i = 0; i < 3; i++) expect((await req('POST', '/api/v1/partner-enquiries', { body: enquiry(), ip: `10.3.3.${i}` })).statusCode).toBe(201);
    const fourth = await req('POST', '/api/v1/partner-enquiries', { body: enquiry(), ip: '10.3.3.9' });
    expect(fourth.statusCode).toBe(400);
    expect(fourth.json().reason).toBe('too_many');
    // A different person from another network is not affected.
    expect((await req('POST', '/api/v1/partner-enquiries', { body: enquiry({ phone: '0782 000 111' }), ip: '10.4.4.4' })).statusCode).toBe(201);
  });
});

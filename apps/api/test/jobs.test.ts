import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { sectionForApiPath, sectionForPage, staffAllowed } from '@betpro/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let owner: string;
let jpeg: Buffer;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown; raw?: Buffer; type?: string } = {}) =>
  app.inject({
    method,
    url,
    payload: (opts.raw ?? opts.body) as object,
    headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.type ? { 'content-type': opts.type } : {}) },
  });

const login = async (email: string, password: string) => (await req('POST', '/api/admin/auth/login', { body: { email, password } })).json().token as string;

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', PUSH_PROVIDER: 'memory', JOB_UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'jobs-')) }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#2255cc' } }).jpeg().toBuffer();
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`truncate job_application_files, job_applications, notifications, user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'owner@example.com', passwordHash: await hashPassword('owner-pass-123456'), role: 'owner' });
  owner = await login('owner@example.com', 'owner-pass-123456');
});

async function player(phone: string) {
  const r = await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Tendai Moyo' } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().token as string;
}
async function upload(token: string, kind: string, raw: Buffer, type: string) {
  return req('POST', `/api/v1/jobs/files?kind=${kind}`, { token, raw, type });
}
const form = (fileIds: string[], over: object = {}) => ({
  position: 'support',
  fullName: 'Tendai Moyo',
  email: 'tendai@example.com',
  province: 'Harare',
  country: 'Zimbabwe',
  town: 'Mbare',
  salaryBand: '200_300',
  experienceLevel: '1_2',
  experience: 'Two years answering customers at a mobile money shop.',
  knowsUs: 'player',
  whatsappChannels: 3,
  whatsappFollowers: 4500,
  supportPlan: 'I will share BetProStar promotions on my three WhatsApp channels every day.',
  fileIds,
  confirm: true,
  ...over,
});
async function apply(token: string) {
  const cv = (await upload(token, 'cv', PDF, 'application/pdf')).json().id;
  const id = (await upload(token, 'id', jpeg, 'image/jpeg')).json().id;
  const r = await req('POST', '/api/v1/jobs/apply', { token, body: form([cv, id]) });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as number;
}

describe('staff sections', () => {
  it('maps admin API paths and pages to sections, and refuses what belongs to none', () => {
    expect(sectionForApiPath('/api/admin/players/5/wallet')).toBe('players');
    expect(sectionForApiPath('/api/admin/tickets/staff-markets?x=1')).toBe('bets');
    expect(sectionForApiPath('/api/admin/me')).toBe('always');
    expect(sectionForApiPath('/api/admin/finance/summary')).toBe('owner');
    expect(sectionForApiPath('/api/admin/jobs')).toBe('owner');
    expect(sectionForApiPath('/api/admin/something-new')).toBeNull();
    expect(sectionForPage('/settle-markets')).toBe('bets');
    expect(sectionForPage('/')).toBe('dashboard');
    expect(sectionForPage('/staff')).toBe('owner');
    expect(staffAllowed({ players: 'view' }, 'players', 'view')).toBe(true);
    expect(staffAllowed({ players: 'view' }, 'players', 'manage')).toBe(false);
    expect(staffAllowed({ players: 'manage' }, 'players', 'manage')).toBe(true);
    expect(staffAllowed({ players: 'manage' }, 'owner', 'view')).toBe(false);
    expect(staffAllowed({}, null, 'view')).toBe(false);
  });
});

describe('job applications', () => {
  it('a player applies with CV and ID; documents are checked and kept private', async () => {
    const t = await player('+263771000001');
    expect((await req('GET', '/api/v1/jobs/me', { token: t })).json()).toMatchObject({ application: null, canApply: true });

    // Anything that is not a PDF or a real picture is refused.
    const bad = await upload(t, 'cv', Buffer.from('MZ not a document'), 'application/pdf');
    expect(bad.statusCode).toBe(400);
    expect((await upload(t, 'selfie', jpeg, 'image/jpeg')).statusCode).toBe(400);
    // The ID is required.
    const cv = (await upload(t, 'cv', PDF, 'application/pdf')).json();
    expect(cv).toMatchObject({ kind: 'cv', mime: 'application/pdf' });
    const noId = await req('POST', '/api/v1/jobs/apply', { token: t, body: form([cv.id]) });
    expect(noId.statusCode).toBe(400);
    expect(noId.json().reason).toBe('missing_id');

    const pic = (await upload(t, 'id', jpeg, 'image/jpeg')).json();
    expect(pic.mime).toBe('image/webp');
    // Another player cannot use these files.
    const other = await player('+263771000002');
    expect((await req('POST', '/api/v1/jobs/apply', { token: other, body: form([cv.id, pic.id]) })).statusCode).toBe(400);

    const ok = await req('POST', '/api/v1/jobs/apply', { token: t, body: form([cv.id, pic.id]) });
    expect(ok.statusCode, ok.body).toBe(201);
    // Only one application at a time.
    const again = await req('POST', '/api/v1/jobs/apply', { token: t, body: form([cv.id, pic.id]) });
    expect(again.statusCode).toBe(409);
    expect((await req('GET', '/api/v1/jobs/me', { token: t })).json()).toMatchObject({ application: { status: 'new', position: 'support' }, canApply: false });

    // The owner sees everything and can open the documents.
    const list = await req('GET', '/api/admin/jobs?status=new', { token: owner });
    expect(list.json().counts.new).toBe(1);
    const detail = (await req('GET', `/api/admin/jobs/${ok.json().id}`, { token: owner })).json();
    expect(detail).toMatchObject({ fullName: 'Tendai Moyo', phone: '+263771000001', province: 'Harare', salaryBand: '200_300', whatsappChannels: 3, knowsUs: 'player' });
    expect(detail.files.map((f: { kind: string }) => f.kind).sort()).toEqual(['cv', 'id']);
    const file = await req('GET', `/api/admin/jobs/files/${cv.id}`, { token: owner });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    expect(file.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('rejecting tells the player why; approving creates a staff login with the chosen sections', async () => {
    const t = await player('+263771000003');
    const id = await apply(t);
    const noReason = await req('POST', `/api/admin/jobs/${id}/status`, { token: owner, body: { status: 'rejected' } });
    expect(noReason.statusCode).toBe(400);
    expect((await req('POST', `/api/admin/jobs/${id}/status`, { token: owner, body: { status: 'shortlisted' } })).statusCode).toBe(201);
    const notes = await handle.sql<{ title: string }[]>`select title from notifications order by id`;
    expect(notes.map((n) => n.title)).toContain('You are shortlisted');

    const approved = await req('POST', `/api/admin/jobs/${id}/approve`, {
      token: owner,
      body: { email: 'tendai@betprostar.com', fullName: 'Tendai Moyo', permissions: { support: 'manage', players: 'view' } },
    });
    expect(approved.statusCode, approved.body).toBe(201);
    const { temporaryPassword, email } = approved.json();
    expect(temporaryPassword).toMatch(/^[\w-]{12}$/);
    expect((await req('GET', '/api/v1/jobs/me', { token: t })).json().application.status).toBe('approved');

    // The new staff member can only do what was given.
    const staff = await login(email, temporaryPassword);
    expect((await req('GET', '/api/admin/me', { token: staff })).json()).toMatchObject({ role: 'staff', permissions: { support: 'manage', players: 'view' } });
    expect((await req('GET', '/api/admin/players', { token: staff })).statusCode).toBe(200);
    const change = await req('PATCH', '/api/admin/players/1', { token: staff, body: { status: 'suspended' } });
    expect(change.statusCode).toBe(403);
    expect(change.json().message).toBe('Your role only lets you view this section');
    expect((await req('GET', '/api/admin/payments/withdrawals', { token: staff })).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/settings', { token: staff })).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/jobs', { token: staff })).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/staff', { token: staff })).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/chat/unread', { token: staff })).statusCode).toBe(200);

    // The owner widens access; blocking the login signs it out at once.
    const staffId = approved.json().staffId;
    expect((await req('PATCH', `/api/admin/staff/${staffId}`, { token: owner, body: { permissions: { support: 'manage', players: 'manage', payments: 'view' } } })).statusCode).toBe(200);
    expect((await req('GET', '/api/admin/payments/withdrawals', { token: staff })).statusCode).toBe(200);
    expect((await req('PATCH', `/api/admin/staff/${staffId}`, { token: owner, body: { active: false } })).statusCode).toBe(200);
    expect((await req('GET', '/api/admin/me', { token: staff })).statusCode).toBe(401);

    const audit = await handle.sql<{ action: string }[]>`select action from admin_audit_log order by id`;
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['jobs.shortlisted', 'jobs.approved', 'staff.updated']));
  });

  it('only the owner manages staff; owners and yourself cannot be changed there', async () => {
    const created = await req('POST', '/api/admin/staff', { token: owner, body: { email: 'ops@betprostar.com', fullName: 'Ops Person', role: 'staff', permissions: { bets: 'manage' } } });
    expect(created.statusCode, created.body).toBe(201);
    const dup = await req('POST', '/api/admin/staff', { token: owner, body: { email: 'ops@betprostar.com', fullName: 'Again', permissions: {} } });
    expect(dup.statusCode).toBe(409);
    expect((await req('POST', '/api/admin/staff', { token: owner, body: { email: 'x@betprostar.com', fullName: 'X', permissions: { nonsense: 'view' } } })).statusCode).toBe(400);
    expect((await req('PATCH', '/api/admin/staff/1', { token: owner, body: { active: false } })).statusCode).toBe(403);

    const reset = await req('POST', `/api/admin/staff/${created.json().id}/password`, { token: owner, body: {} });
    expect(reset.json().temporaryPassword).toMatch(/^[\w-]{12}$/);
    const ops = await login('ops@betprostar.com', reset.json().temporaryPassword);
    expect((await req('GET', '/api/admin/tickets', { token: ops })).statusCode).toBe(200);
    expect((await req('GET', '/api/admin/staff', { token: ops })).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/finance', { token: ops })).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/stats', { token: ops })).statusCode).toBe(403);
  });

  it('staff see only the Dashboard parts the owner ticked; the rest is left out by the server', async () => {
    const created = await req('POST', '/api/admin/staff', {
      token: owner,
      body: { email: 'desk@betprostar.com', fullName: 'Desk', role: 'staff', permissions: { dashboard: 'view', dash_matches: 'view' }, password: 'desk-pass-12345' },
    });
    expect(created.statusCode, created.body).toBe(201);
    const desk = await login('desk@betprostar.com', 'desk-pass-12345');
    await player('+263771000009');
    const own = (await req('GET', '/api/admin/stats', { token: owner })).json();
    const s1 = (await req('GET', '/api/admin/stats', { token: desk })).json();
    // Matches are shown; player numbers, balances and admins are not.
    expect(s1.events).toEqual(own.events);
    expect(s1.activeSports).toBe(own.activeSports);
    expect(s1).toMatchObject({ registeredPlayers: 0, newPlayersToday: 0, playersBalanceCents: 0, players: 0, activeAdmins: 0 });
    expect(own.registeredPlayers).toBeGreaterThan(0);
    // Money, risk and activity parts are refused until ticked; Analytics stays closed.
    expect((await req('GET', '/api/admin/dash-today', { token: desk })).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/dash-overview', { token: desk })).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/dash-activity', { token: desk })).statusCode).toBe(403);

    const id = created.json().id;
    const upd = await req('PATCH', `/api/admin/staff/${id}`, {
      token: owner,
      body: { permissions: { dashboard: 'view', dash_players: 'view', dash_money: 'view', dash_risk: 'view', dash_activity: 'view' } },
    });
    expect(upd.statusCode, upd.body).toBe(200);
    const s2 = (await req('GET', '/api/admin/stats', { token: desk })).json();
    expect(s2.registeredPlayers).toBe(own.registeredPlayers);
    expect(s2.playersBalanceCents).toBe(own.playersBalanceCents);
    expect(s2.activeSports).toBe(0); // matches no longer ticked
    const t = await req('GET', '/api/admin/dash-today', { token: desk });
    expect(t.statusCode, t.body).toBe(200);
    expect(t.json().today.sportsbook).toBeDefined();
    expect(t.json().yesterday.money).toBeDefined();
    expect((await req('GET', '/api/admin/dash-overview', { token: desk })).json().funds).toBeDefined();
    expect(Array.isArray((await req('GET', '/api/admin/dash-activity', { token: desk })).json().data)).toBe(true);
    expect((await req('GET', '/api/admin/analytics?period=today', { token: desk })).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/audit', { token: desk })).statusCode).toBe(403);
  });
});

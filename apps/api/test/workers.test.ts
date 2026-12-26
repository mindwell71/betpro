import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { DEFAULT_WORKER_PLANS, monthKey, nextTier, previousMonthKey, tierReward, workerReleaseTimes } from '@betpro/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { WalletService } from '../src/wallet/wallet.service';
import { WorkersService } from '../src/workers/workers.module';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
const TZ = 'Africa/Harare';
let app: NestFastifyApplication;
let handle: DbHandle;
let owner: string;
let jpeg: Buffer;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

const req = (method: 'GET' | 'POST' | 'PUT', url: string, opts: { token?: string; body?: unknown; raw?: Buffer; type?: string } = {}) =>
  app.inject({
    method,
    url,
    payload: (opts.raw ?? opts.body) as object,
    headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.type ? { 'content-type': opts.type } : {}) },
  });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(
    loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', PUSH_PROVIDER: 'memory', REPORTS_TIMEZONE: TZ, JOB_UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'workers-')) }),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#2255cc' } }).jpeg().toBuffer();
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`truncate worker_earnings, workers, app_settings, job_application_files, job_applications, notifications, ledger_entries, ledger_transactions, wallet_accounts, user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'owner@example.com', passwordHash: await hashPassword('owner-pass-123456'), role: 'owner' });
  owner = (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token;
});

async function player(phone: string, referralCode?: string) {
  const r = await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Rudo Banda', referralCode } });
  expect(r.statusCode, r.body).toBe(201);
  const token = r.json().token as string;
  return { token, id: (await req('GET', '/api/v1/me', { token })).json().id as number };
}
async function applyAs(token: string, position: string) {
  const cv = (await req('POST', '/api/v1/jobs/files?kind=cv', { token, raw: PDF, type: 'application/pdf' })).json().id;
  const id = (await req('POST', '/api/v1/jobs/files?kind=id', { token, raw: jpeg, type: 'image/jpeg' })).json().id;
  return req('POST', '/api/v1/jobs/apply', {
    token,
    body: {
      position,
      fullName: 'Rudo Banda',
      email: 'rudo@example.com',
      province: 'Harare',
      country: 'Zimbabwe',
      town: 'Glen View',
      salaryBand: '200_300',
      experienceLevel: '1_2',
      experience: 'Two years at a mobile money shop helping customers.',
      knowsUs: 'player',
      whatsappChannels: 2,
      whatsappFollowers: 900,
      supportPlan: 'I will bring customers from my shop and my WhatsApp channels.',
      fileIds: [cv, id],
      confirm: true,
    },
  });
}
const deposit = (userId: number, usd: number) =>
  req('POST', `/api/admin/players/${userId}/wallet`, { token: owner, body: { type: 'deposit', amountUsd: usd, note: 'cash', requestId: randomUUID() } });

describe('worker pay levels', () => {
  it('pays the highest level reached, and nothing below the first', () => {
    const tiers = [{ target: 60, rewardCents: 5000 }, { target: 30, rewardCents: 2000 }];
    expect(tierReward(tiers, 29)).toEqual({ rewardCents: 0, level: 0 });
    expect(tierReward(tiers, 30)).toEqual({ rewardCents: 2000, level: 1 });
    expect(tierReward(tiers, 75)).toEqual({ rewardCents: 5000, level: 2 });
    expect(nextTier(tiers, 31)).toEqual({ target: 60, rewardCents: 5000 });
    expect(nextTier(tiers, 60)).toBeNull();
    expect(previousMonthKey('2027-01')).toBe('2026-12');
  });
});

describe('till operators and marketing workers', () => {
  it('the owner reviews the application; once approved the till operator gets a link and their customers count', async () => {
    const w = await player('+263771500001');
    const r = await applyAs(w.token, 'till');
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ status: 'new' });
    // Waits for the owner: not a worker yet.
    expect((await req('GET', '/api/v1/me', { token: w.token })).json().isWorker).toBe(false);
    expect((await req('GET', '/api/v1/worker', { token: w.token })).statusCode).toBe(404);
    const ok = await req('POST', `/api/admin/jobs/${r.json().id}/approve-worker`, { token: owner });
    expect(ok.statusCode, ok.body).toBe(201);
    expect((await req('POST', `/api/admin/jobs/${r.json().id}/approve-worker`, { token: owner })).statusCode).toBe(400); // once
    expect((await req('GET', '/api/v1/me', { token: w.token })).json().isWorker).toBe(true);

    const dash = (await req('GET', '/api/v1/worker', { token: w.token })).json();
    expect(dash.worker).toMatchObject({ position: 'till', positionLabel: 'Till operator' });
    expect(dash.worker.code).toMatch(/^[A-Z2-9]{9}$/);
    expect(dash.targets.map((t: { id: string }) => t.id)).toEqual(['till-customers', 'till-deposits']);

    // The link opens sign-up, and customers who use it count for the worker.
    expect((await req('POST', '/api/v1/referrals/click', { body: { code: dash.worker.code } })).statusCode).toBe(200);
    const c1 = await player('+263771500002', dash.worker.code);
    const c2 = await player('+263771500003', dash.worker.code);
    await player('+263771500004'); // no link: not theirs
    await deposit(c1.id, 40);
    await deposit(c2.id, 25);
    const after = (await req('GET', '/api/v1/worker', { token: w.token })).json();
    expect(after.customers).toBe(2);
    expect(after.targets.find((t: { id: string }) => t.id === 'till-customers').value).toBe(2);
    expect(after.targets.find((t: { id: string }) => t.id === 'till-deposits').value).toBe(6500);
    expect(after.targets[0].next).toMatchObject({ target: 30, toGo: 28 });

    // A rejected application never becomes a worker; other jobs can't be approved as workers.
    const x = await player('+263771500005');
    const xa = (await applyAs(x.token, 'marketing')).json().id;
    expect((await req('POST', `/api/admin/jobs/${xa}/status`, { token: owner, body: { status: 'rejected', reason: 'No ID shown' } })).statusCode).toBe(201);
    expect((await req('POST', `/api/admin/jobs/${xa}/approve-worker`, { token: owner })).statusCode).toBe(400);
    expect((await req('GET', '/api/v1/worker', { token: x.token })).statusCode).toBe(404);
    const s = await player('+263771500006');
    const sa = (await applyAs(s.token, 'support')).json().id;
    expect((await req('POST', `/api/admin/jobs/${sa}/approve-worker`, { token: owner })).json().reason).toBe('not_worker_job');
  });

  it('the owner adds a worker by phone number without an application', async () => {
    const w = await player('+263771700001');
    const r = await req('POST', '/api/admin/workers', { token: owner, body: { phone: '0771 700 001', position: 'marketing' } });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ phone: '+263771700001', position: 'marketing', name: 'Rudo Banda' });
    expect(r.json().code).toMatch(/^[A-Z2-9]{9}$/);
    const dash = (await req('GET', '/api/v1/worker', { token: w.token })).json();
    expect(dash.worker.position).toBe('marketing');
    expect(dash.targets.length).toBeGreaterThan(0);
    // Twice in the same job: refused. Unknown phone or job: refused. Only the owner may add.
    expect((await req('POST', '/api/admin/workers', { token: owner, body: { phone: '+263771700001', position: 'marketing' } })).json().reason).toBe('already_worker');
    expect((await req('POST', '/api/admin/workers', { token: owner, body: { phone: '0779999999', position: 'till' } })).json().reason).toBe('no_player');
    expect((await req('POST', '/api/admin/workers', { token: owner, body: { phone: '+263771700001', position: 'cashier' } })).json().reason).toBe('bad_position');
    expect((await req('POST', '/api/admin/workers', { token: w.token, body: { phone: '+263771700001', position: 'till' } })).statusCode).toBe(401);
    // Moving them to the other job keeps the same link.
    const moved = await req('POST', '/api/admin/workers', { token: owner, body: { phone: '+263771700001', position: 'till', name: 'Rudo B.' } });
    expect(moved.json()).toMatchObject({ code: r.json().code, position: 'till', name: 'Rudo B.' });
  });

  it('month end locks the pay, Monday 08:00 pays it once into the balance', async () => {
    // Small targets so a test can reach them.
    const plans = {
      till: DEFAULT_WORKER_PLANS.till,
      marketing: [
        { id: 'mkt-signups', metric: 'signups', minDepositCents: 0, tiers: [{ target: 2, rewardCents: 1000 }, { target: 3, rewardCents: 2500 }] },
        { id: 'mkt-depositors', metric: 'depositing_signups', minDepositCents: 500, tiers: [{ target: 2, rewardCents: 700 }] },
        { id: 'mkt-deposits', metric: 'deposit_volume', minDepositCents: 0, tiers: [{ target: 100_000, rewardCents: 9000 }] },
      ],
    };
    expect((await req('PUT', '/api/admin/workers/plans', { token: owner, body: plans })).statusCode).toBe(200);
    const w = await player('+263771600001');
    const appId = (await applyAs(w.token, 'marketing')).json().id;
    expect((await req('POST', `/api/admin/jobs/${appId}/approve-worker`, { token: owner })).statusCode).toBe(201);
    const code = (await req('GET', '/api/v1/worker', { token: w.token })).json().worker.code;
    const a = await player('+263771600002', code);
    const b = await player('+263771600003', code);
    const c = await player('+263771600004', code);
    await deposit(a.id, 10);
    await deposit(b.id, 3); // under the $5 minimum
    await deposit(c.id, 6);

    const svc = app.get(WorkersService);
    const wallet = app.get(WalletService);
    // Pretend the month ended: run month end as if it were the first day of next month.
    const now = new Date();
    const thisMonth = monthKey(TZ, now);
    const [y, m] = thisMonth.split('-').map(Number) as [number, number];
    const firstOfNext = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1, 10));
    const closed = await svc.closeMonths(firstOfNext);
    expect(closed).toEqual({ month: thisMonth, recorded: 2 });
    expect(await svc.closeMonths(firstOfNext)).toEqual({ month: thisMonth, recorded: 0 }); // never twice

    const dash = (await req('GET', '/api/v1/worker', { token: w.token })).json();
    expect(dash.lockedCents).toBe(2500 + 700); // 3 sign-ups → level 2; 2 depositors → level 1; $19 deposits → nothing
    expect(dash.history.find((h: { metric: string }) => h.metric === 'deposit_volume')).toMatchObject({ amountCents: 0, level: 0 });
    expect(await wallet.balanceCents(w.id)).toBe(0); // locked

    // Before the Monday after month end: still locked.
    const { next } = workerReleaseTimes(TZ, firstOfNext);
    expect(await svc.releaseDue(new Date(next.getTime() - 60_000))).toEqual({ workers: 0, cents: 0 });
    // From that Monday 08:00: paid once.
    expect(await svc.releaseDue(new Date(next.getTime() + 60_000))).toEqual({ workers: 1, cents: 3200 });
    expect(await svc.releaseDue(new Date(next.getTime() + 120_000))).toEqual({ workers: 0, cents: 0 });
    expect(await wallet.balanceCents(w.id)).toBe(3200);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
    const paid = (await req('GET', '/api/v1/worker', { token: w.token })).json();
    expect(paid).toMatchObject({ lockedCents: 0, paidCents: 3200 });

    // The owner sees every worker; staff and players can't.
    const list = (await req('GET', '/api/admin/workers', { token: owner })).json();
    expect(list.workers[0]).toMatchObject({ position: 'marketing', customers: 3, paidCents: 3200 });
    expect((await req('GET', '/api/admin/workers', { token: w.token })).statusCode).toBe(401);
  });
});

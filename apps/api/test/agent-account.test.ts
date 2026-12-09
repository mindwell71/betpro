import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, agentCommissions, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
async function player(phone: string) {
  const token = (await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player' } })).json().token as string;
  return { token, id: (await req('GET', '/api/v1/me', { token })).json().id as number };
}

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
  await handle.sql`truncate agent_payouts, agent_applications, agent_commissions, referral_clicks, agents, notifications, ledger_entries, ledger_transactions, wallet_accounts, user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

describe('becoming an agent', () => {
  it('players request; staff approve or reject (with a reason)', async () => {
    const a = await player('+263771800001');
    const b = await player('+263771800002');
    expect((await req('GET', '/api/v1/agent', { token: a.token })).statusCode).toBe(403); // not an agent yet
    expect((await req('POST', '/api/v1/agent/apply', { token: a.token, body: { displayName: 'Tino Sales', message: 'I run a shop in Harare' } })).statusCode).toBe(201);
    expect((await req('POST', '/api/v1/agent/apply', { token: a.token, body: { displayName: 'Again' } })).json().reason).toBe('already_pending');
    await req('POST', '/api/v1/agent/apply', { token: b.token, body: { displayName: 'Bee' } });
    const list = (await req('GET', '/api/admin/agent-applications', { token: adminToken })).json().data;
    expect(list.map((x: { displayName: string }) => x.displayName)).toEqual(['Bee', 'Tino Sales']);

    const ida = list[1].id;
    const r = await req('POST', `/api/admin/agent-applications/${ida}/approve`, { token: adminToken });
    expect(r.statusCode).toBe(200);
    expect((await req('GET', '/api/v1/agent', { token: a.token })).json()).toMatchObject({ displayName: 'Tino Sales', status: 'active' });
    expect((await req('POST', `/api/admin/agent-applications/${ida}/approve`, { token: adminToken })).json().reason).toBe('already_decided');
    expect((await req('POST', '/api/v1/agent/apply', { token: a.token, body: { displayName: 'Tino' } })).json().reason).toBe('already_agent');

    await req('POST', `/api/admin/agent-applications/${list[0].id}/reject`, { token: adminToken, body: { reason: 'Please verify your ID first' } });
    const mine = (await req('GET', '/api/v1/agent/application', { token: b.token })).json();
    expect(mine).toMatchObject({ isAgent: false, application: { status: 'rejected', rejectReason: 'Please verify your ID first' } });
    // After a rejection they can ask again.
    expect((await req('POST', '/api/v1/agent/apply', { token: b.token, body: { displayName: 'Bee' } })).statusCode).toBe(201);
  });
});

describe('agent account: locked until Wednesday 12:00', () => {
  it('only commission from before the last release can be moved to the wallet, once', async () => {
    const a = await player('+263771800011');
    await req('POST', '/api/v1/agent/apply', { token: a.token, body: { displayName: 'Agent A' } });
    const [app1] = (await req('GET', '/api/admin/agent-applications', { token: adminToken })).json().data;
    const { agentId } = (await req('POST', `/api/admin/agent-applications/${app1.id}/approve`, { token: adminToken })).json();
    const old = new Date(Date.now() - 10 * 86_400_000); // always before the last Wednesday 12:00
    await handle.db.insert(agentCommissions).values([
      { agentId, kind: 'ticket_stake', sourceRef: 'ticket:old-1', baseAmountCents: 1000, rateBp: 3000, capCents: 300, amountCents: 300, createdAt: old },
      { agentId, kind: 'first_deposit', sourceRef: 'deposit:old-2', baseAmountCents: 400, rateBp: 2500, capCents: 300, amountCents: 100, createdAt: old },
      { agentId, kind: 'ticket_stake', sourceRef: 'ticket:new-1', baseAmountCents: 500, rateBp: 3000, capCents: 300, amountCents: 150 },
      { agentId, kind: 'ticket_stake', sourceRef: 'ticket:old-rev', baseAmountCents: 500, rateBp: 3000, capCents: 300, amountCents: 150, createdAt: old, status: 'reversed' },
    ]);
    let acc = (await req('GET', '/api/v1/agent/account', { token: a.token })).json();
    expect(acc).toMatchObject({ availableCents: 400, lockedCents: 150, withdrawnCents: 0 });
    expect(new Date(acc.nextReleaseAt).getTime()).toBeGreaterThan(Date.now());

    const w = await req('POST', '/api/v1/agent/account/withdraw', { token: a.token });
    expect(w.json()).toMatchObject({ amountCents: 400, balanceCents: 400 });
    expect(await app.get(WalletService).balanceCents(a.id)).toBe(400);
    const again = await req('POST', '/api/v1/agent/account/withdraw', { token: a.token });
    expect(again.statusCode).toBe(409);
    expect(again.json().message).toMatch(/locked until Wednesday/);
    acc = (await req('GET', '/api/v1/agent/account', { token: a.token })).json();
    expect(acc).toMatchObject({ availableCents: 0, lockedCents: 150, withdrawnCents: 400 });
    expect(await app.get(WalletService).ledgerIsBalanced()).toBe(true);

    // A suspended agent cannot move money.
    await handle.db.insert(agentCommissions).values({ agentId, kind: 'ticket_stake', sourceRef: 'ticket:old-3', baseAmountCents: 100, rateBp: 3000, capCents: 300, amountCents: 30, createdAt: old });
    await req('PATCH', `/api/admin/agents/${agentId}`, { token: adminToken, body: { status: 'suspended' } });
    expect((await req('POST', '/api/v1/agent/account/withdraw', { token: a.token })).json().reason).toBe('agent_suspended');
    // Non-agents have no agent account.
    const b = await player('+263771800012');
    expect((await req('GET', '/api/v1/agent/account', { token: b.token })).statusCode).toBe(403);
  });
});

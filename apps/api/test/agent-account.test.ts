import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { WalletService } from '../src/wallet/wallet.service';
import { AgentAccountService } from '../src/agent-account/agent-account.module';
import { CommissionService } from '../src/agents/commission.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;

const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, opts: { token?: string; body?: unknown } = {}) =>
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
  await handle.sql`truncate agent_adjustments, agent_payouts, agent_applications, agent_commissions, referral_clicks, agents, notifications, ledger_entries, ledger_transactions, wallet_accounts, user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

describe('becoming an agent', () => {
  it('a request is approved automatically, at once', async () => {
    const a = await player('+263771800001');
    expect((await req('GET', '/api/v1/agent', { token: a.token })).statusCode).toBe(403); // not an agent yet
    const t0 = Date.now();
    const r = await req('POST', '/api/v1/agent/apply', { token: a.token, body: { displayName: 'Tino Sales', message: 'I run a shop in Harare' } });
    expect(Date.now() - t0).toBeLessThan(500);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ status: 'approved' });
    expect((await req('GET', '/api/v1/agent', { token: a.token })).json()).toMatchObject({ displayName: 'Tino Sales', status: 'active' });
    expect((await req('POST', '/api/v1/agent/apply', { token: a.token, body: { displayName: 'Tino' } })).json().reason).toBe('already_agent');
    const list = (await req('GET', '/api/admin/agent-applications?status=all', { token: adminToken })).json().data;
    expect(list).toEqual([expect.objectContaining({ displayName: 'Tino Sales', status: 'approved' })]);
    expect((await req('GET', '/api/admin/agent-applications', { token: adminToken })).json().data).toEqual([]); // nothing waiting
  });
});

describe('locked agent account, released automatically on Wednesday 12:00', () => {
  it('commission goes into the locked account at once; the release pays it into the wallet, once', async () => {
    const a = await player('+263771800011');
    await req('POST', '/api/v1/agent/apply', { token: a.token, body: { displayName: 'Agent A' } });
    const agentId = (await req('GET', '/api/v1/agent', { token: a.token })).json().id as number;
    const c = await player('+263771800012');
    await handle.sql`update users set referred_by_agent_id = ${agentId} where id = ${c.id}`;
    const commission = app.get(CommissionService);
    const wallet = app.get(WalletService);
    const svc = app.get(AgentAccountService);

    // First deposit $10 → $2.50; a $5 ticket → $1.50. Both go straight into the locked account.
    await commission.onDeposit({ customerId: c.id, depositId: 'dep-1', amountCents: 1000, isFirstDeposit: true });
    await commission.onTicketPlaced({ customerId: c.id, ticketId: '101', stakeCents: 500 });
    let acc = (await req('GET', '/api/v1/agent/account', { token: a.token })).json();
    expect(acc).toMatchObject({ lockedCents: 400, releasedCents: 0 });
    expect(new Date(acc.nextReleaseAt).getTime()).toBeGreaterThan(Date.now());
    expect(await wallet.balanceCents(a.id)).toBe(0); // locked: not in the wallet
    expect(await svc.releaseDue()).toEqual({ agents: 0, cents: 0 }); // not Wednesday 12:00 yet

    // At the next Wednesday 12:00 it is released into the wallet automatically, once.
    const afterRelease = new Date(acc.nextReleaseAt);
    afterRelease.setMinutes(afterRelease.getMinutes() + 1);
    expect(await svc.releaseDue(afterRelease)).toEqual({ agents: 1, cents: 400 });
    expect(await svc.releaseDue(afterRelease)).toEqual({ agents: 0, cents: 0 });
    expect(await wallet.balanceCents(a.id)).toBe(400);
    acc = (await req('GET', '/api/v1/agent/account', { token: a.token })).json();
    expect(acc).toMatchObject({ releasedCents: 400 });

    // A ticket voided after release is taken off the next release.
    await commission.onTicketVoided('101');
    await commission.onTicketPlaced({ customerId: c.id, ticketId: '102', stakeCents: 1000 }); // $3.00
    const weekLater = new Date(afterRelease.getTime() + 7 * 86_400_000);
    expect(await svc.releaseDue(weekLater)).toEqual({ agents: 1, cents: 300 - 150 });
    expect(await wallet.balanceCents(a.id)).toBe(550);
    expect(await wallet.ledgerIsBalanced()).toBe(true);

    // Suspended agents get nothing released; non-agents have no agent account.
    await commission.onTicketPlaced({ customerId: c.id, ticketId: '103', stakeCents: 1000 });
    await req('PATCH', `/api/admin/agents/${agentId}`, { token: adminToken, body: { status: 'suspended' } });
    expect(await svc.releaseDue(new Date(weekLater.getTime() + 7 * 86_400_000))).toEqual({ agents: 0, cents: 0 });
    expect((await req('GET', '/api/v1/agent/account', { token: c.token })).statusCode).toBe(403);
  });
});

describe('staff add money to or take money off an agent account', () => {
  it('the admin agents list puts the strongest first: highest balance, then most earned', async () => {
    const mk = async (phone: string, name: string) => {
      const p = await player(phone);
      await req('POST', '/api/v1/agent/apply', { token: p.token, body: { displayName: name } });
      return (await req('GET', '/api/v1/agent', { token: p.token })).json().id as number;
    };
    const low = await mk('+263771800031', 'Agent Low');
    const high = await mk('+263771800032', 'Agent High');
    const none = await mk('+263771800033', 'Agent None');
    await req('POST', `/api/admin/agents/${low}/adjust`, { token: adminToken, body: { direction: 'add', amountUsd: 3, reason: 'test' } });
    await req('POST', `/api/admin/agents/${high}/adjust`, { token: adminToken, body: { direction: 'add', amountUsd: 30, reason: 'test' } });
    const ids = (await req('GET', '/api/admin/agents', { token: adminToken })).json().data.map((x: { id: number }) => x.id);
    expect(ids.indexOf(high)).toBeLessThan(ids.indexOf(low));
    expect(ids.indexOf(low)).toBeLessThan(ids.indexOf(none));
  });

  it('staff edit an agent\'s sign-ups: the count, dashboard, level and competitions follow; never below 0', async () => {
    const p = await player('+263771800041');
    await req('POST', '/api/v1/agent/apply', { token: p.token, body: { displayName: 'Agent S' } });
    const agentId = (await req('GET', '/api/v1/agent', { token: p.token })).json().id as number;
    const comp = await req('POST', '/api/admin/agent-competitions', {
      token: adminToken,
      body: { name: 'Sign-up race', metric: 'signups', startsAt: new Date(Date.now() - 3_600_000).toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(), tiers: [{ target: 5, rewardCents: 100 }] },
    });
    let r = await req('POST', `/api/admin/agents/${agentId}/signups`, { token: adminToken, body: { delta: 7, reason: 'Customers registered at the till' } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ signups: 7, changed: 7 });
    const listed = (await req('GET', '/api/admin/agents', { token: adminToken })).json().data.find((x: { id: number }) => x.id === agentId);
    expect(listed.signups).toBe(7);
    expect((await req('GET', '/api/v1/agent/stats?period=today', { token: p.token })).json().signups.value).toBe(7);
    const board = (await req('GET', `/api/admin/agent-competitions/${comp.json().id}`, { token: adminToken })).json().data;
    expect(board.find((x: { agentId: number }) => x.agentId === agentId).progress).toBe(7);
    // Taking off more than there are stops at 0; a reason is required; only staff can do it.
    r = await req('POST', `/api/admin/agents/${agentId}/signups`, { token: adminToken, body: { delta: -20, reason: 'Duplicates removed' } });
    expect(r.json()).toEqual({ signups: 0, changed: -7 });
    expect((await req('POST', `/api/admin/agents/${agentId}/signups`, { token: adminToken, body: { delta: 2, reason: '' } })).statusCode).toBe(400);
    expect((await req('POST', `/api/admin/agents/${agentId}/signups`, { token: p.token, body: { delta: 2, reason: 'x y z' } })).statusCode).toBe(401);
    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data.map((x: { action: string }) => x.action);
    expect(audit).toContain('agent.signups_adjust');
  });

  it('staff remove a manual change: money (still locked) and sign-ups are undone as if never made', async () => {
    const p = await player('+263771800051');
    await req('POST', '/api/v1/agent/apply', { token: p.token, body: { displayName: 'betprostar' } });
    const agentId = (await req('GET', '/api/v1/agent', { token: p.token })).json().id as number;
    await req('POST', `/api/admin/agents/${agentId}/adjust`, { token: adminToken, body: { direction: 'add', amountUsd: 50, reason: 'Mistake' } });
    await req('POST', `/api/admin/agents/${agentId}/signups`, { token: adminToken, body: { delta: 9, reason: 'Mistake' } });
    let ch = (await req('GET', `/api/admin/agents/${agentId}/manual-changes`, { token: adminToken })).json();
    expect(ch.money).toEqual([expect.objectContaining({ amountCents: 5000, reason: 'Mistake', released: false })]);
    expect(ch.signups).toEqual([expect.objectContaining({ delta: 9 })]);
    expect((await req('DELETE', `/api/admin/agents/${agentId}/manual-changes/money/${ch.money[0].id}`, { token: adminToken })).statusCode).toBe(200);
    expect((await req('DELETE', `/api/admin/agents/${agentId}/manual-changes/signups/${ch.signups[0].id}`, { token: adminToken })).statusCode).toBe(200);
    ch = (await req('GET', `/api/admin/agents/${agentId}/manual-changes`, { token: adminToken })).json();
    expect(ch).toEqual({ money: [], signups: [] });
    const listed = (await req('GET', '/api/admin/agents', { token: adminToken })).json().data.find((x: { id: number }) => x.id === agentId);
    expect(listed).toMatchObject({ lockedCents: 0, signups: 0 });
    expect((await req('GET', '/api/v1/agent/account', { token: p.token })).json()).toMatchObject({ lockedCents: 0, adjustments: [] });
    // A change already paid out with a Wednesday release cannot be removed.
    await req('POST', `/api/admin/agents/${agentId}/adjust`, { token: adminToken, body: { direction: 'add', amountUsd: 5, reason: 'Old' } });
    await handle.sql`update agent_adjustments set created_at = now() - interval '30 days' where agent_id = ${agentId}`;
    const old = (await req('GET', `/api/admin/agents/${agentId}/manual-changes`, { token: adminToken })).json().money[0];
    expect(old.released).toBe(true);
    expect((await req('DELETE', `/api/admin/agents/${agentId}/manual-changes/money/${old.id}`, { token: adminToken })).json().reason).toBe('released');
    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data.map((x: { action: string }) => x.action);
    expect(audit).toEqual(expect.arrayContaining(['agent.account_change_removed', 'agent.signups_change_removed']));
  });

  it('adjustments join the locked account, are released on Wednesday, and cannot go below zero', async () => {
    const a = await player('+263771800021');
    await req('POST', '/api/v1/agent/apply', { token: a.token, body: { displayName: 'Agent B' } });
    const agentId = (await req('GET', '/api/v1/agent', { token: a.token })).json().id as number;
    const wallet = app.get(WalletService);
    const svc = app.get(AgentAccountService);

    // Add $20: locked at once, the agent is told why, and it shows in the admin agent list.
    let r = await req('POST', `/api/admin/agents/${agentId}/adjust`, { token: adminToken, body: { direction: 'add', amountUsd: 20, reason: 'Bonus for top sales in June' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ lockedCents: 2000 });
    let acc = (await req('GET', '/api/v1/agent/account', { token: a.token })).json();
    expect(acc.lockedCents).toBe(2000);
    expect(acc.adjustments[0]).toMatchObject({ amountCents: 2000, reason: 'Bonus for top sales in June' });
    expect(await wallet.balanceCents(a.id)).toBe(0);
    const agentsList = (await req('GET', '/api/admin/agents', { token: adminToken })).json().data;
    expect(agentsList.find((x: { id: number }) => x.id === agentId).lockedCents).toBe(2000);
    const notes = (await req('GET', '/api/v1/notifications', { token: a.token })).json();
    expect(JSON.stringify(notes)).toContain('$20.00 was added to your agent account');

    // Take off $5: fine. Take off more than is left: refused, nothing changes.
    r = await req('POST', `/api/admin/agents/${agentId}/adjust`, { token: adminToken, body: { direction: 'subtract', amountUsd: 5, reason: 'Duplicate bonus corrected' } });
    expect(r.json()).toMatchObject({ lockedCents: 1500 });
    r = await req('POST', `/api/admin/agents/${agentId}/adjust`, { token: adminToken, body: { direction: 'subtract', amountUsd: 16, reason: 'Too much' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toContain('$15.00');
    expect((await req('GET', `/api/admin/agents/${agentId}/account`, { token: adminToken })).json().lockedCents).toBe(1500);

    // A reason is required; the audit log records each change.
    expect((await req('POST', `/api/admin/agents/${agentId}/adjust`, { token: adminToken, body: { direction: 'add', amountUsd: 1, reason: '' } })).statusCode).toBe(400);
    const audit = await handle.sql`select action from admin_audit_log where entity = 'agent' order by id`;
    expect(audit.map((x) => x.action)).toEqual(['agent.account_add', 'agent.account_subtract']);

    // Released into the wallet at the next Wednesday 12:00, once.
    const after = new Date(acc.nextReleaseAt);
    after.setMinutes(after.getMinutes() + 1);
    expect(await svc.releaseDue(after)).toEqual({ agents: 1, cents: 1500 });
    expect(await svc.releaseDue(after)).toEqual({ agents: 0, cents: 0 });
    expect(await wallet.balanceCents(a.id)).toBe(1500);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
    expect((await svc.account(agentId, after)).lockedCents).toBe(0);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { CommissionService } from '../src/agents/commission.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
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
  const res = await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } });
  expect(res.statusCode).toBe(201);
  return res.json().token as string;
}

async function makeAgent(phone: string, name: string) {
  const token = await player(phone);
  const res = await req('POST', '/api/admin/agents', { token: adminToken, body: { phone, displayName: name } });
  expect(res.statusCode).toBe(201);
  const agent = res.json();
  return { token, agent, code: agent.code as string };
}

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 2 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '10000', TRUST_PROXY: 'false' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents, phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

describe('admin creates agents', () => {
  it('promotes a verified player with a random code that reveals nothing, and audits it', async () => {
    const { agent } = await makeAgent('+263771000001', 'Tendai Moyo');
    expect(agent.code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    expect(agent.code).not.toMatch(/TENDAI|MOYO|BET/);
    expect(agent).toMatchObject({ firstDepositRateBp: 2500, firstDepositCapCents: 300, ticketStakeRateBp: 3000, ticketCapCents: 300 });
    const list = (await req('GET', '/api/admin/agents', { token: adminToken })).json().data;
    expect(list[0]).toMatchObject({ displayName: 'Tendai Moyo', phone: '+263771000001', clicks: 0, signups: 0 });
    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data;
    expect(audit[0].action).toBe('agent.create');
  });

  it('refuses unknown numbers and duplicate agents', async () => {
    expect((await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771999999', displayName: 'X Y' } })).json().reason).toBe('no_player');
    await makeAgent('+263771000001', 'Agent One');
    expect((await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263771000001', displayName: 'Again' } })).json().reason).toBe('already_agent');
  });

  it('can give an agent a new link; the old one stops working', async () => {
    const { agent, code } = await makeAgent('+263771000001', 'Agent One');
    const fresh = (await req('POST', `/api/admin/agents/${agent.id}/new-link`, { token: adminToken })).json();
    expect(fresh.code).not.toBe(code);
    expect((await req('POST', '/api/v1/referrals/click', { body: { code } })).statusCode).toBe(404);
    expect((await req('POST', '/api/v1/referrals/click', { body: { code: fresh.code } })).statusCode).toBe(200);
  });
});

describe('referral links', () => {
  it('counts clicks, ignoring quick repeats from the same visitor', async () => {
    const { token, code: ONE } = await makeAgent('+263771000001', 'Agent One');
    await req('POST', '/api/v1/referrals/click', { body: { code: ONE.toLowerCase() }, ip: '10.0.0.1' });
    await req('POST', '/api/v1/referrals/click', { body: { code: ONE }, ip: '10.0.0.1' }); // refresh: ignored
    await req('POST', '/api/v1/referrals/click', { body: { code: ONE }, ip: '10.0.0.2' });
    expect((await req('POST', '/api/v1/referrals/click', { body: { code: 'NOPE' } })).statusCode).toBe(404);
    const stats = (await req('GET', '/api/v1/agent/stats?period=today', { token })).json();
    expect(stats.clicks).toEqual({ value: 2, available: true });
    expect((await handle.sql`select visitor_hash from referral_clicks limit 1`)[0]!.visitor_hash).not.toContain('10.0.0');
  });

  it('players who sign up through the link become the agent’s customers', async () => {
    const { token, code: ONE } = await makeAgent('+263771000001', 'Agent One');
    await player('+263771000010', ONE.toLowerCase());
    await player('+263771000011', ONE);
    await player('+263771000012'); // no link
    await req('POST', '/api/v1/auth/register', { body: { phone: '+263771000013', password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode: ONE } }); // active at once: counts too
    await player('+263771000014', 'bad code!'); // malformed codes never block sign-up

    const stats = (await req('GET', '/api/v1/agent/stats?period=all_time', { token })).json();
    expect(stats.signups.value).toBe(3);
    expect(stats.unverifiedSignups.value).toBe(0);
    expect(stats.deposited).toEqual({ value: 0, available: true });
    expect(stats.ticketsPlayed).toEqual({ value: 0, available: true });

    const customers = (await req('GET', '/api/v1/agent/customers?period=all_time', { token })).json();
    expect(customers.total).toBe(3);
    expect(customers.data[0].maskedPhone).toMatch(/^\+263 ••• ••• \d{3}$/);
    expect(JSON.stringify(customers)).not.toContain('771000010');
  });

  it('a player can never be moved to another agent later', async () => {
    const a = await makeAgent('+263771000001', 'Agent A');
    const AAA = a.code;
    const b = await makeAgent('+263771000002', 'Agent B');
    const BBB = b.code;
    await req('POST', '/api/v1/auth/register', { body: { phone: '+263771000010', password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode: AAA } });
    await handle.sql`update phone_codes set created_at = created_at - interval '2 minutes'`;
    await req('POST', '/api/v1/auth/register', { body: { phone: '+263771000010', password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode: BBB } });
    expect((await req('GET', '/api/v1/agent/customers?period=all_time', { token: a.token })).json().total).toBe(1);
    expect((await req('GET', '/api/v1/agent/customers?period=all_time', { token: b.token })).json().total).toBe(0);
  });

  it('suspended agents’ links stop working', async () => {
    const { agent, code: ONE } = await makeAgent('+263771000001', 'Agent One');
    await req('PATCH', `/api/admin/agents/${agent.id}`, { token: adminToken, body: { status: 'suspended' } });
    expect((await req('POST', '/api/v1/referrals/click', { body: { code: ONE } })).statusCode).toBe(404);
  });
});

describe('agent dashboard periods and privacy', () => {
  it('filters by period', async () => {
    const { token, agent, code: ONE } = await makeAgent('+263771000001', 'Agent One');
    await player('+263771000010', ONE);
    await player('+263771000011', ONE);
    // Move one customer and one click back to last year.
    await handle.sql`update users set created_at = created_at - interval '400 days' where phone = '+263771000011'`;
    await req('POST', '/api/v1/referrals/click', { body: { code: ONE }, ip: '10.0.0.9' });
    await handle.sql`update referral_clicks set created_at = created_at - interval '400 days'`;
    await req('POST', '/api/v1/referrals/click', { body: { code: ONE }, ip: '10.0.0.8' });

    const today = (await req('GET', '/api/v1/agent/stats?period=today', { token })).json();
    expect([today.signups.value, today.clicks.value]).toEqual([1, 1]);
    const all = (await req('GET', '/api/v1/agent/stats?period=all_time', { token })).json();
    expect([all.signups.value, all.clicks.value, all.totalCustomers.value]).toEqual([2, 2, 2]);
    expect((await req('GET', '/api/v1/agent/stats?period=yesterday', { token })).json().signups.value).toBe(0);
    expect(today.period.timeZone).toBe('Africa/Harare');

    // The date 400 days ago in Harare (the site's time zone), not UTC: they differ between 22:00 and midnight UTC.
    const old = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Harare' }).format(new Date(Date.now() - 400 * 86_400_000));
    const custom = (await req('GET', `/api/v1/agent/stats?period=custom&from=${old}&to=${old}`, { token })).json();
    expect(custom.signups.value + custom.clicks.value).toBeGreaterThanOrEqual(1);
    expect((await req('GET', '/api/v1/agent/stats?period=custom&from=2026-12-10&to=2026-12-01', { token })).json().reason).toBe('invalid_period');
    expect(agent.id).toBeGreaterThan(0);
  });

  it('agents can only open their own customers; players who are not agents get 403', async () => {
    const a = await makeAgent('+263771000001', 'Agent A');
    const AAA = a.code;
    const b = await makeAgent('+263771000002', 'Agent B');
    const BBB = b.code;
    await player('+263771000010', AAA);
    const id = (await req('GET', '/api/v1/agent/customers?period=all_time', { token: a.token })).json().data[0].id;
    const mine = await req('GET', `/api/v1/agent/customers/${id}`, { token: a.token });
    expect(mine.json()).toMatchObject({ id, ticketsAvailable: true });
    expect((await req('GET', `/api/v1/agent/customers/${id}`, { token: b.token })).statusCode).toBe(404);
    const plain = await player('+263771000020');
    expect((await req('GET', '/api/v1/agent/stats', { token: plain })).statusCode).toBe(403);
    expect((await req('GET', '/api/v1/agent/stats')).statusCode).toBe(401);
  });

  it('customers’ names (entered at registration) show on the agent dashboard', async () => {
    const a = await makeAgent('+263771000001', 'Agent A');
    const AAA = a.code;
    await req('POST', '/api/v1/auth/register', { body: { phone: '+263771000010', password: 'goodpass123', acceptTerms: true, fullName: 'Rudo Chikwanha', referralCode: AAA } });
    const c = (await req('GET', '/api/v1/agent/customers?period=all_time', { token: a.token })).json().data[0];
    expect(c.name).toBe('Rudo Chikwanha');
    expect((await req('GET', '/api/v1/me', { token: a.token })).json()).toMatchObject({ isAgent: true, fullName: 'Test Player' });
  });
});

describe('commission engine: 25% of first deposit (max $3) + 30% of each ticket stake (max $3)', () => {
  async function setup() {
    const a = await makeAgent('+263771000001', 'Agent A');
    await player('+263771000010', a.code);
    const [c] = await handle.sql`select id from users where phone = '+263771000010'`;
    return { ...a, customerId: c!.id as number, engine: app.get(CommissionService) };
  }

  it('pays 25% of the first deposit, capped at $3, and never for later deposits', async () => {
    const { engine, customerId, token } = await setup();
    expect(await engine.onDeposit({ customerId, depositId: 'd1', amountCents: 1000, isFirstDeposit: true })).toMatchObject({ paid: true, amountCents: 250 });
    expect(await engine.onDeposit({ customerId, depositId: 'd2', amountCents: 5000, isFirstDeposit: false })).toMatchObject({ paid: false, reason: 'not_first_deposit' });
    // Even if the caller wrongly flags another deposit as first, the database refuses a second one.
    expect(await engine.onDeposit({ customerId, depositId: 'd3', amountCents: 5000, isFirstDeposit: true })).toMatchObject({ paid: false, reason: 'already_recorded' });
    const stats = (await req('GET', '/api/v1/agent/stats?period=all_time', { token })).json();
    expect(stats.commission.value).toBe(250);
    expect(stats.commissionFirstDeposit.value).toBe(250);
    expect(stats.balance.value).toBe(250);
  });

  it('caps the first-deposit commission at $3', async () => {
    const { engine, customerId } = await setup();
    expect(await engine.onDeposit({ customerId, depositId: 'big', amountCents: 100_000, isFirstDeposit: true })).toMatchObject({ amountCents: 300 });
  });

  it('pays 30% of every ticket stake, capped at $3 per ticket, once per ticket', async () => {
    const { engine, customerId, token } = await setup();
    expect(await engine.onTicketPlaced({ customerId, ticketId: 't1', stakeCents: 500 })).toMatchObject({ amountCents: 150 }); // $5 → $1.50
    expect(await engine.onTicketPlaced({ customerId, ticketId: 't2', stakeCents: 2000 })).toMatchObject({ amountCents: 300 }); // $20 → $3 cap
    expect(await engine.onTicketPlaced({ customerId, ticketId: 't2', stakeCents: 2000 })).toMatchObject({ reason: 'already_recorded' });
    const stats = (await req('GET', '/api/v1/agent/stats?period=today', { token })).json();
    expect(stats.commissionTickets.value).toBe(450);
  });

  it('reverses the commission of a voided ticket', async () => {
    const { engine, customerId, token } = await setup();
    await engine.onTicketPlaced({ customerId, ticketId: 't1', stakeCents: 500 });
    await engine.onTicketPlaced({ customerId, ticketId: 't2', stakeCents: 500 });
    expect(await engine.onTicketVoided('t1')).toBe(true);
    expect(await engine.onTicketVoided('t1')).toBe(false);
    expect((await req('GET', '/api/v1/agent/stats?period=all_time', { token })).json().commission.value).toBe(150);
  });

  it('pays nothing for players without an agent, or while the agent is suspended', async () => {
    const { engine, agent } = await setup();
    await player('+263771000020');
    const [solo] = await handle.sql`select id from users where phone = '+263771000020'`;
    expect(await engine.onTicketPlaced({ customerId: solo!.id as number, ticketId: 'x', stakeCents: 500 })).toMatchObject({ reason: 'not_referred' });
    await req('PATCH', `/api/admin/agents/${agent.id}`, { token: adminToken, body: { status: 'suspended' } });
    const [c] = await handle.sql`select id from users where phone = '+263771000010'`;
    expect(await engine.onTicketPlaced({ customerId: c!.id as number, ticketId: 'y', stakeCents: 500 })).toMatchObject({ reason: 'agent_inactive' });
  });

  it('uses each agent’s own plan when staff change it', async () => {
    const { engine, customerId, agent } = await setup();
    const res = await req('PATCH', `/api/admin/agents/${agent.id}`, { token: adminToken, body: { ticketStakePercent: 10, ticketCapUsd: 1.5 } });
    expect(res.json()).toMatchObject({ ticketStakeRateBp: 1000, ticketCapCents: 150 });
    expect(await engine.onTicketPlaced({ customerId, ticketId: 't9', stakeCents: 500 })).toMatchObject({ amountCents: 50 });
    expect(await engine.onTicketPlaced({ customerId, ticketId: 't10', stakeCents: 5000 })).toMatchObject({ amountCents: 150 });
  });

  it('never shows the agent their commission rates or maximums (staff only)', async () => {
    const { token } = await setup();
    const res = (await req('GET', '/api/v1/agent', { token })).json();
    expect(res).not.toHaveProperty('planText');
    expect(res).not.toHaveProperty('plan');
    expect(JSON.stringify(res)).not.toMatch(/%|Rate|max|Cap|2500|3000|300/); // case-sensitive: random codes are upper-case
  });
});

describe('commission levels by sign-ups (set by staff)', () => {
  const levelsBody = (enabled: boolean, depositedOnly = false) => ({
    enabled,
    depositedOnly,
    levels: [
      { minSignups: 0, firstDepositPercent: 10, firstDepositCapUsd: 100, ticketStakePercent: 10, ticketCapUsd: 100 },
      { minSignups: 2, firstDepositPercent: 50, firstDepositCapUsd: 100, ticketStakePercent: 40, ticketCapUsd: 100 },
    ],
  });

  it('agents unlock higher percentages as their sign-ups grow; off = their own plan', async () => {
    const { token, code, agent } = await makeAgent('+263771000501', 'Level Agent');
    const engine = app.get(CommissionService);
    const save = await req('PATCH', '/api/admin/agents/levels', { token: adminToken, body: levelsBody(true) });
    expect(save.statusCode).toBe(200);
    expect((await req('GET', '/api/admin/agents/levels', { token: adminToken })).json()).toMatchObject({ enabled: true, levels: [{ minSignups: 0, ticketStakeRateBp: 1000 }, { minSignups: 2, ticketStakeRateBp: 4000 }] });

    await player('+263771000502', code);
    await handle.sql`update users set phone_verified_at = now() where referred_by_agent_id = ${agent.id}`;
    const [c1] = await handle.sql<{ id: number }[]>`select id from users where phone = '+263771000502'`;
    // 1 sign-up: level 1 (10% of a $10 stake = $1.00)
    expect(await engine.onTicketPlaced({ customerId: c1!.id, ticketId: 'L1', stakeCents: 1000 })).toMatchObject({ paid: true, amountCents: 100 });
    let me = (await req('GET', '/api/v1/agent', { token })).json();
    expect(me.levels).toEqual({ depositedOnly: false, signups: 1, level: 1, current: { minSignups: 0 }, next: { minSignups: 2, level: 2, signupsLeft: 1 }, levels: [{ minSignups: 0 }, { minSignups: 2 }] });
    expect(JSON.stringify(me)).not.toMatch(/Rate|%/); // the rates of each level are for staff only

    await player('+263771000503', code);
    await handle.sql`update users set phone_verified_at = now() where referred_by_agent_id = ${agent.id}`;
    // 2 sign-ups: level 2 unlocked (40% of $10 = $4.00)
    expect(await engine.onTicketPlaced({ customerId: c1!.id, ticketId: 'L2', stakeCents: 1000 })).toMatchObject({ paid: true, amountCents: 400 });
    me = (await req('GET', '/api/v1/agent', { token })).json();
    expect(me.levels).toMatchObject({ signups: 2, level: 2, next: null });

    // "Only sign-ups who deposited": nobody has deposited, so back to level 1.
    await req('PATCH', '/api/admin/agents/levels', { token: adminToken, body: levelsBody(true, true) });
    expect(await engine.onTicketPlaced({ customerId: c1!.id, ticketId: 'L3', stakeCents: 1000 })).toMatchObject({ paid: true, amountCents: 100 });

    // Levels off: the agent's own plan (standard 30%, max $3).
    await req('PATCH', '/api/admin/agents/levels', { token: adminToken, body: levelsBody(false) });
    expect(await engine.onTicketPlaced({ customerId: c1!.id, ticketId: 'L4', stakeCents: 1000 })).toMatchObject({ paid: true, amountCents: 300 });
    expect((await req('GET', '/api/v1/agent', { token })).json().levels).toBeNull();
  });

  it('refuses levels that do not start at 0 or do not go up', async () => {
    const bad = levelsBody(true);
    bad.levels[1]!.minSignups = 0;
    const r = await req('PATCH', '/api/admin/agents/levels', { token: adminToken, body: bad });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toBe('Level 2 must need more sign-ups than level 1');
  });
});

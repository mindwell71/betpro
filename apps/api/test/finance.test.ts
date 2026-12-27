import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { BettingService } from '../src/betting/betting.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let owner: string;
let admin: string;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Harare' });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', REPORTS_TIMEZONE: 'Africa/Harare' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`truncate bank_checks, business_entries, business_partners, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, user_sessions, users, admin_audit_log, admin_sessions, admin_users,
    selections, markets, events, teams, competitions, sports restart identity cascade`;
  const pw = await hashPassword('owner-pass-123456');
  await handle.db.insert(adminUsers).values([{ email: 'owner@example.com', passwordHash: pw, role: 'owner' }, { email: 'ops@example.com', passwordHash: pw, role: 'admin' }]);
  owner = (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token;
  admin = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'owner-pass-123456' } })).json().token;
});

describe('business finance', () => {
  it('records investment and expenses; net profit = betting profit − expenses; owner only', async () => {
    // Betting profit: a player deposits $50, stakes $20 and loses → +$20 for the business.
    const token = (await req('POST', '/api/v1/auth/register', { body: { phone: '+263771900001', password: 'goodpass123', acceptTerms: true, fullName: 'Test Player' } })).json().token as string;
    const pid = (await req('GET', '/api/v1/me', { token })).json().id as number;
    await req('POST', `/api/admin/players/${pid}/wallet`, { token: owner, body: { type: 'deposit', amountUsd: 50, note: 'cash', requestId: `req-${Date.now()}-${++seq}` } });
    const db = handle.db;
    const [sport] = await db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football' }).returning();
    const [c] = await db.insert(competitions).values({ sportId: sport!.id, name: 'L' }).returning();
    const [h, a] = await db.insert(teams).values([{ sportId: sport!.id, name: 'H' }, { sportId: sport!.id, name: 'A' }]).returning();
    const [e] = await db.insert(events).values({ sportId: sport!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 86_400_000) }).returning();
    const [m] = await db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
    const [s] = await db.insert(selections).values({ marketId: m!.id, label: '1', name: 'Home', odds: '2.000' }).returning();
    const placed = await req('POST', '/api/v1/tickets', { token, body: { selections: [{ selectionId: s!.id, odds: 2 }], stake: 20, clientRequestId: `ticket-${Date.now()}-${++seq}` } });
    expect(placed.statusCode, placed.body).toBe(201);
    await handle.sql`update events set status = 'finished', home_score = 0, away_score = 1, regulation_home_score = 0, regulation_away_score = 1 where id = ${e!.id}`;
    await app.get(BettingService).settlePending();

    const add = (body: object, t = owner) => req('POST', '/api/admin/finance/entries', { token: t, body: { occurredOn: today(), ...body } });
    expect((await add({ kind: 'investment', category: 'Owner capital', amountCents: 100_000 })).statusCode).toBe(201);
    expect((await add({ kind: 'expense', category: 'Rent', amountCents: 500, note: 'Office' })).statusCode).toBe(201);
    const fee = (await add({ kind: 'expense', category: 'Hosting & servers', amountCents: 300 })).json();
    // Other staff can neither add nor see the books.
    expect((await add({ kind: 'expense', category: 'Rent', amountCents: 1 }, admin)).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/finance', { token: admin })).statusCode).toBe(403);
    expect((await add({ kind: 'expense', category: 'Rent', amountCents: 0 })).statusCode).toBe(400);

    let r = (await req('GET', '/api/admin/finance?period=today', { token: owner })).json();
    expect(r.period).toMatchObject({ bettingProfitCents: 2000, expensesCents: 800, netProfitCents: 1200, investedCents: 100_000 });
    expect(r.period.expensesByCategory).toEqual([{ category: 'Rent', totalCents: 500, entries: 1 }, { category: 'Hosting & servers', totalCents: 300, entries: 1 }]);
    expect(r.allTime).toMatchObject({ netProfitCents: 1200, investedCents: 100_000, paidBackBp: 120, positionCents: 101_200 });
    expect(r.entries).toHaveLength(3);

    // Deleting an expense puts the profit back.
    expect((await req('DELETE', `/api/admin/finance/entries/${fee.id}`, { token: owner })).statusCode).toBe(200);
    r = (await req('GET', '/api/admin/finance?period=all_time', { token: owner })).json();
    expect(r.period).toMatchObject({ expensesCents: 500, netProfitCents: 1500 });
    // Player money is never touched by the books.
    expect(Number((await handle.sql`select balance_cents from wallet_accounts where kind = 'player'`)[0]!.balance_cents)).toBe(3000);
  });

  it('business cash for the Dashboard: cash in minus withdrawals sent, expenses and partner payments; owner only', async () => {
    const token = (await req('POST', '/api/v1/auth/register', { body: { phone: '+263771900009', password: 'goodpass123', acceptTerms: true, fullName: 'Cash Player' } })).json().token as string;
    const pid = (await req('GET', '/api/v1/me', { token })).json().id as number;
    await req('POST', `/api/admin/players/${pid}/wallet`, { token: owner, body: { type: 'deposit', amountUsd: 50, note: 'cash', requestId: `req-${Date.now()}-${++seq}` } });
    await handle.sql`insert into withdrawals (user_id, full_name, ecocash_number, amount_cents, status, client_request_id) values
      (${pid}, 'Cash Player', '+263771900009', 1000, 'paid', 'w1'), (${pid}, 'Cash Player', '+263771900009', 700, 'pending', 'w2'), (${pid}, 'Cash Player', '+263771900009', 900, 'rejected', 'w3')`;
    const add = (body: object) => req('POST', '/api/admin/finance/entries', { token: owner, body: { occurredOn: today(), ...body } });
    const partner = (await req('POST', '/api/admin/finance/partners', { token: owner, body: { name: 'Tendai', ownershipPercent: 30 } })).json();
    expect((await add({ kind: 'investment', category: 'Partner capital', amountCents: 20_000, partnerId: partner.id })).statusCode).toBe(201);
    expect((await add({ kind: 'investment', category: 'Owner capital', amountCents: 30_000 })).statusCode).toBe(201);
    expect((await add({ kind: 'expense', category: 'Rent', amountCents: 2_500 })).statusCode).toBe(201);
    expect((await add({ kind: 'distribution', category: 'Profit share', amountCents: 1_500, partnerId: partner.id })).statusCode).toBe(201);

    const r = await req('GET', '/api/admin/finance/cash', { token: owner });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({
      partnersInvestedCents: 20_000,
      ownerInvestedCents: 30_000,
      depositsCents: 5_000,
      cashInCents: 55_000,
      withdrawalsCents: 1_000, // only the one sent
      pendingWithdrawalsCents: 700,
      expensesCents: 2_500,
      paidToPartnersCents: 1_500,
      cashOutCents: 5_000,
      cashCents: 50_000,
      siteProfitAllTimeCents: 0,
      netProfitCents: -2_500,
    });
    expect((await req('GET', '/api/admin/finance/cash', { token: admin })).statusCode).toBe(403);
  });

  it('money in the business: starts from the amount typed, then adds deposits and investments and takes off withdrawals sent, expenses and partner payments', async () => {
    const token = (await req('POST', '/api/v1/auth/register', { body: { phone: '+263771900019', password: 'goodpass123', acceptTerms: true, fullName: 'Bank Player' } })).json().token as string;
    const pid = (await req('GET', '/api/v1/me', { token })).json().id as number;
    const dep = (usd: number) => req('POST', `/api/admin/players/${pid}/wallet`, { token: owner, body: { type: 'deposit', amountUsd: usd, note: 'cash', requestId: `req-${Date.now()}-${++seq}` } });
    expect((await req('GET', '/api/admin/finance/bank', { token: owner })).json()).toMatchObject({ check: null, balanceCents: null });
    await dep(20); // before the amount was typed: already inside it, not counted again

    const set = await req('POST', '/api/admin/finance/bank', { token: owner, body: { amountCents: 250_000, note: 'bank + EcoCash + cash' } });
    expect(set.statusCode, set.body).toBe(201);
    expect(set.json()).toMatchObject({ balanceCents: 250_000 });

    await dep(50);
    await handle.sql`insert into withdrawals (user_id, full_name, ecocash_number, amount_cents, status, client_request_id, decided_at) values
      (${pid}, 'Bank Player', '+263771900019', 1000, 'paid', 'b1', now()), (${pid}, 'Bank Player', '+263771900019', 700, 'pending', 'b2', null), (${pid}, 'Bank Player', '+263771900019', 400, 'rejected', 'b3', now())`;
    const add = (body: object) => req('POST', '/api/admin/finance/entries', { token: owner, body: { occurredOn: today(), ...body } });
    const partner = (await req('POST', '/api/admin/finance/partners', { token: owner, body: { name: 'Rudo', ownershipPercent: 20 } })).json();
    expect((await add({ kind: 'investment', category: 'Partner capital', amountCents: 10_000, partnerId: partner.id })).statusCode).toBe(201);
    expect((await add({ kind: 'expense', category: 'Rent', amountCents: 2_500 })).statusCode).toBe(201);
    expect((await add({ kind: 'distribution', category: 'Profit share', amountCents: 1_500, partnerId: partner.id })).statusCode).toBe(201);

    // A $100 deposit through the payment gateway: the gateway keeps 2% ($2.00), a business cost.
    await handle.sql`insert into payments (user_id, method, amount_cents, status, reference, paid_at) values (${pid}, 'ecocash', 10000, 'paid', 'BPSDTEST1', now()), (${pid}, 'ecocash', 5000, 'failed', 'BPSDTEST2', null)`;

    const b = (await req('GET', '/api/admin/finance/bank', { token: owner })).json();
    expect(b.since).toMatchObject({ depositsCents: 5_000, investedCents: 10_000, withdrawalsCents: 1_000, expensesCents: 2_500, gatewayFeesCents: 200, gatewayFeeBp: 200, partnersCents: 1_500 });
    expect(b.balanceCents).toBe(250_000 + 5_000 + 10_000 - 1_000 - 2_500 - 200 - 1_500);
    expect(b.days).toHaveLength(1);
    expect(b.days[0]).toMatchObject({ changeCents: 9_800, balanceCents: 259_800 });
    // Of that money, the player's balance ($70 deposited) belongs to them; the rest is the business's own.
    expect(b.owed).toMatchObject({ playersCents: 7_000, totalCents: 7_000 });
    expect(b.ownCents).toBe(259_800 - 7_000);
    // A player losing a $10 bet moves $10 from "players" to "own"; the total stays the same.
    await handle.sql`update wallet_accounts set balance_cents = balance_cents - 1000 where user_id = ${pid} and kind = 'player'`;
    const b2 = (await req('GET', '/api/admin/finance/bank', { token: owner })).json();
    expect(b2.balanceCents).toBe(259_800);
    expect(b2.ownCents).toBe(259_800 - 6_000);

    // The fee shows in the business cash and on the player's page with their totals.
    const cash = (await req('GET', '/api/admin/finance/cash', { token: owner })).json();
    expect(cash).toMatchObject({ gatewayFeesCents: 200, gatewayFeeBp: 200, expensesCents: 2_700 });
    const pl = (await req('GET', `/api/admin/players/${pid}`, { token: owner })).json();
    expect(pl.money).toMatchObject({ depositedCents: 7_000, depositCount: 2, gatewayDepositedCents: 10_000, gatewayFeesCents: 200, withdrawnCents: 1_000, withdrawalCount: 1, pendingWithdrawalsCents: 700, netCents: 6_000 });
    // The owner can change the fee; 0% removes it.
    expect((await req('PUT', '/api/admin/finance/gateway-fee', { token: owner, body: { percent: 2.5 } })).json()).toEqual({ percent: 2.5, since: '2026-12-27' });
    expect((await req('GET', '/api/admin/finance/cash', { token: owner })).json().gatewayFeesCents).toBe(250);
    expect((await req('PUT', '/api/admin/finance/gateway-fee', { token: admin, body: { percent: 0 } })).statusCode).toBe(403);
    await req('PUT', '/api/admin/finance/gateway-fee', { token: owner, body: { percent: 2 } });
    // The fee only counts from the start day: a deposit paid before it is not charged.
    await handle.sql`insert into payments (user_id, method, amount_cents, status, reference, paid_at) values (${pid}, 'ecocash', 20000, 'paid', 'BPSDOLD1', '2026-12-20T10:00:00Z')`;
    expect((await req('GET', `/api/admin/players/${pid}`, { token: owner })).json().money).toMatchObject({ gatewayFeesCents: 200 });
    // Moving the start day earlier counts it too ($200 × 2% = $4).
    expect((await req('PUT', '/api/admin/finance/gateway-fee', { token: owner, body: { percent: 2, since: '2026-12-01' } })).json()).toEqual({ percent: 2, since: '2026-12-01' });
    expect((await req('GET', `/api/admin/players/${pid}`, { token: owner })).json().money).toMatchObject({ gatewayFeesCents: 600 });
    // Reports: deposits after the fee.
    const rep = (await req('GET', '/api/admin/analytics?period=all_time', { token: owner })).json();
    expect(rep.money).toMatchObject({ gatewayFeesCents: 600, gatewayFeeBp: 200 });
    expect(rep.money.depositsAfterFeesCents).toBe(rep.money.depositsCents - 600);
    await req('PUT', '/api/admin/finance/gateway-fee', { token: owner, body: { percent: 2, since: '2026-12-27' } });

    // Correcting it starts again from the new amount; earlier amounts are kept.
    const again = (await req('POST', '/api/admin/finance/bank', { token: owner, body: { amountCents: 255_000 } })).json();
    expect(again).toMatchObject({ balanceCents: 255_000, days: [] });
    expect(again.history.map((h: { amountCents: number }) => h.amountCents)).toEqual([255_000, 250_000]);
    // Only the owner.
    expect((await req('GET', '/api/admin/finance/bank', { token: admin })).statusCode).toBe(403);
    expect((await req('POST', '/api/admin/finance/bank', { token: admin, body: { amountCents: 1 } })).statusCode).toBe(403);
    expect((await req('POST', '/api/admin/finance/bank', { token: owner, body: { amountCents: -5 } })).statusCode).toBe(400);
  });

  it('partners: ownership up to 100%, profit share, distributions and what is still owed', async () => {
    const add = (body: object) => req('POST', '/api/admin/finance/entries', { token: owner, body: { occurredOn: today(), ...body } });
    const a = await req('POST', '/api/admin/finance/partners', { token: owner, body: { name: 'Tendai', ownershipPercent: 60 } });
    expect(a.statusCode, a.body).toBe(201);
    const b = (await req('POST', '/api/admin/finance/partners', { token: owner, body: { name: 'Rudo', ownershipPercent: 40, note: 'Signed 1 March' } })).json();
    // More than 100% together is refused; other staff cannot add partners.
    expect((await req('POST', '/api/admin/finance/partners', { token: owner, body: { name: 'Extra', ownershipPercent: 1 } })).json().reason).toBe('ownership_over_100');
    expect((await req('POST', '/api/admin/finance/partners', { token: admin, body: { name: 'X', ownershipPercent: 1 } })).statusCode).toBe(403);

    // No betting profit yet: an expense of $10 makes a loss, so nobody has a profit share.
    expect((await add({ kind: 'investment', category: 'Partner capital', amountCents: 50_000, partnerId: b.id })).statusCode).toBe(201);
    expect((await add({ kind: 'expense', category: 'Rent', amountCents: 1000 })).statusCode).toBe(201);
    let r = (await req('GET', '/api/admin/finance?period=all_time', { token: owner })).json();
    expect(r.partners.find((p: { name: string }) => p.name === 'Rudo')).toMatchObject({ ownershipBp: 4000, capitalCents: 50_000, allTimeShareCents: 0, owedCents: 0 });

    // A payout to a partner must name the partner; it is not an expense.
    expect((await add({ kind: 'distribution', category: 'Profit share', amountCents: 2000 })).json().reason).toBe('partner_required');
    expect((await add({ kind: 'distribution', category: 'Profit share', amountCents: 2000, partnerId: a.json().id })).statusCode).toBe(201);
    r = (await req('GET', '/api/admin/finance?period=all_time', { token: owner })).json();
    expect(r.period).toMatchObject({ expensesCents: 1000, distributedCents: 2000 });
    expect(r.allTime).toMatchObject({ netProfitCents: -1000, distributedCents: 2000, retainedCents: 50_000 - 1000 - 2000 });
    expect(r.partners.find((p: { name: string }) => p.name === 'Tendai')).toMatchObject({ distributedCents: 2000, owedCents: 0 });

    // Editing ownership is checked against the others; deactivating frees the share.
    expect((await req('PATCH', `/api/admin/finance/partners/${b.id}`, { token: owner, body: { name: 'Rudo', ownershipPercent: 50 } })).json().reason).toBe('ownership_over_100');
    expect((await req('PATCH', `/api/admin/finance/partners/${b.id}`, { token: owner, body: { name: 'Rudo', ownershipPercent: 40, active: false } })).statusCode).toBe(200);
    expect((await req('POST', '/api/admin/finance/partners', { token: owner, body: { name: 'Extra', ownershipPercent: 40 } })).statusCode).toBe(201);
    // Deleting a partner keeps their entries.
    expect((await req('DELETE', `/api/admin/finance/partners/${b.id}`, { token: owner })).statusCode).toBe(200);
    expect(Number((await handle.sql`select count(*) as n from business_entries`)[0]!.n)).toBe(3);
  });
});

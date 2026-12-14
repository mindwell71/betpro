import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { BettingService } from '../src/betting/betting.service';
import { checkSms, ManualDepositsService } from '../src/manual-deposits/manual-deposits.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let owner: string;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PUT', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });

const SETTINGS = {
  enabled: true,
  number: '0771234567',
  accountName: 'BetPro Star',
  minCents: 100,
  maxCents: 50_000,
  instantCredit: true,
  instantMaxCents: 5_000,
  maxPendingCents: 10_000,
  maxPendingCount: 3,
  noInstantAfterRejections: 1,
};
const sms = (ref: string, usd: number) => `Transfer Confirmation. ${ref} You have sent USD ${usd.toFixed(2)} to 263771234567 BetPro Star. New wallet balance: USD 3.10.`;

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
  await handle.sql`truncate manual_deposit_allocations, manual_deposits, app_settings, notifications, agent_commissions, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts,
    user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  const pw = await hashPassword('owner-pass-123456');
  await handle.db.insert(adminUsers).values([{ email: 'owner@example.com', passwordHash: pw, role: 'owner' }]);
  owner = (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token;
});

async function player(phone = '+263771960001') {
  const token = (await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player' } })).json().token as string;
  const id = (await req('GET', '/api/v1/me', { token })).json().id as number;
  return { token, id };
}
const enable = () => req('PUT', '/api/admin/manual-deposits/settings', { token: owner, body: SETTINGS });
const submit = (token: string, ref: string, usd: number, text = sms(ref, usd)) =>
  req('POST', '/api/v1/manual-deposits', { token, body: { amountUsd: usd, senderPhone: '0782223333', reference: ref, smsText: text, clientRequestId: `c-${++seq}-${Date.now()}` } });
const balance = async (id: number) => Number((await handle.sql`select balance_cents from wallet_accounts where kind = 'player' and user_id = ${id}`)[0]?.balance_cents ?? 0);
const ledgerSum = async () => Number((await handle.sql`select coalesce(sum(amount_cents), 0) as s from ledger_entries`)[0]!.s);
const dep = async (id: number) => (await handle.sql`select status, locked_cents, spent_cents, winnings_cents, reversed_cents, credited_early from manual_deposits where id = ${id}`)[0]!;
const approve = (id: number) => req('POST', `/api/admin/manual-deposits/${id}/approve`, { token: owner, body: {} });
const reject = (id: number) => req('POST', `/api/admin/manual-deposits/${id}/reject`, { token: owner, body: { reason: 'Not on our EcoCash statement' } });

async function match() {
  const db = handle.db;
  const [sport] = await db.insert(sports).values({ slug: `f-${++seq}`, name: 'Football', icon: 'football' }).returning();
  const [c] = await db.insert(competitions).values({ sportId: sport!.id, name: 'L' }).returning();
  const [h, a] = await db.insert(teams).values([{ sportId: sport!.id, name: 'H' }, { sportId: sport!.id, name: 'A' }]).returning();
  const [e] = await db.insert(events).values({ sportId: sport!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 86_400_000) }).returning();
  const [m] = await db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
  const [s] = await db.insert(selections).values({ marketId: m!.id, label: '1', name: 'Home', odds: '2.000' }).returning();
  return { eventId: e!.id, selectionId: s!.id };
}
const bet = (token: string, selectionId: number, stake: number) => req('POST', '/api/v1/tickets', { token, body: { selections: [{ selectionId, odds: 2 }], stake, clientRequestId: `t-${++seq}-${Date.now()}` } });
async function finish(eventId: number, homeWins: boolean) {
  const [h, a] = homeWins ? [2, 0] : [0, 1];
  await handle.sql`update events set status = 'finished', home_score = ${h}, away_score = ${a}, regulation_home_score = ${h}, regulation_away_score = ${a} where id = ${eventId}`;
  await app.get(BettingService).settlePending();
}

describe('manual EcoCash deposits', () => {
  it('reads the SMS against what the player typed', () => {
    const c = checkSms(sms('MP2412.1530.A1B2C3', 10), { reference: 'MP2412.1530.A1B2C3', amountCents: 1000, receivingNumber: '0771234567', accountName: 'BetPro Star' });
    expect(c.every((x) => x.ok)).toBe(true);
    const bad = checkSms('You have sent USD 5.00 to 0779999999', { reference: 'MP2412.1530.A1B2C3', amountCents: 1000, receivingNumber: '0771234567', accountName: 'BetPro Star' });
    expect(bad.map((x) => x.ok)).toEqual([false, false, false]);
  });

  it('is off until staff switch it on; duplicates are refused', async () => {
    const p = await player();
    expect((await submit(p.token, 'MP2412.1530.A1B2C3', 10)).json().reason).toBe('manual_disabled');
    expect((await enable()).statusCode).toBe(200);
    const view = (await req('GET', '/api/v1/manual-deposits', { token: p.token })).json();
    expect(view).toMatchObject({ enabled: true, number: '0771234567', accountName: 'BetPro Star' });
    expect((await submit(p.token, 'MP2412.1530.A1B2C3', 10)).statusCode).toBe(201);
    expect((await submit(p.token, 'mp2412.1530.a1b2c3', 10, sms('X', 10) + ' other')).json().reason).toBe('duplicate_reference');
    expect((await submit(p.token, 'MP2412.1530.ZZZZZZ', 10, sms('MP2412.1530.A1B2C3', 10))).json().reason).toBe('duplicate_reference');
  });

  it('credits at once but locks it; bets spend it first; reject takes back what is left plus its winnings', async () => {
    await enable();
    const p = await player();
    const d = (await submit(p.token, 'MP2412.1530.AAAAA1', 10)).json();
    expect(d).toMatchObject({ status: 'pending', creditedEarly: true, lockedCents: 1000 });
    expect(await balance(p.id)).toBe(1000);
    // Not withdrawable while being checked.
    const check = (await req('GET', '/api/v1/payments/withdrawal-check', { token: p.token })).json();
    expect(check).toMatchObject({ lockedCents: 1000, availableCents: 0 });
    const w = await req('POST', '/api/v1/payments/withdrawals', { token: p.token, body: { fullName: 'Test Player', ecocash: '0782223333', amountUsd: 5, clientRequestId: `w-${++seq}-xxxxxxxx` } });
    expect(w.statusCode).toBe(400);
    expect(w.json().message).toContain('still checking');

    const m = await match();
    expect((await bet(p.token, m.selectionId, 4)).statusCode).toBe(201);
    expect(await dep(d.id)).toMatchObject({ locked_cents: '600', spent_cents: '400' });
    await finish(m.eventId, true); // pays $8
    expect(await dep(d.id)).toMatchObject({ locked_cents: '1400', winnings_cents: '800' });
    expect(await balance(p.id)).toBe(1400);

    expect((await reject(d.id)).json()).toMatchObject({ ok: true, reversedCents: 1400 });
    expect(await balance(p.id)).toBe(0);
    expect(await dep(d.id)).toMatchObject({ status: 'rejected', locked_cents: '0', reversed_cents: '1400' });
    expect(await ledgerSum()).toBe(0);
    // A rejected deposit is not counted as a deposit in the reports.
    const report = (await req('GET', '/api/admin/analytics?period=today', { token: owner })).json();
    expect(report.money).toMatchObject({ depositsCents: 0, depositCount: 0, depositors: 0 });
    const [tx] = await handle.sql`select kind, description from ledger_transactions where reference = ${`manual:${d.id}`}`;
    expect(tx).toMatchObject({ kind: 'correction' });
    expect(tx!.description).toContain('REJECTED');
    // A second decision is refused; the player was told.
    expect((await approve(d.id)).statusCode).toBe(409);
    expect((await handle.sql`select title from notifications where user_id = ${p.id} order by id`).map((r) => r.title)).toContain('EcoCash deposit not confirmed');
  });

  it('approve: money already lost stays lost; the rest becomes withdrawable', async () => {
    await enable();
    const p = await player();
    const d = (await submit(p.token, 'MP2412.1530.BBBBB1', 10)).json();
    const m = await match();
    await bet(p.token, m.selectionId, 6);
    await finish(m.eventId, false); // lost
    expect(await balance(p.id)).toBe(400);
    expect((await approve(d.id)).statusCode).toBe(200);
    expect(await dep(d.id)).toMatchObject({ status: 'approved', locked_cents: '0' });
    expect(await balance(p.id)).toBe(400);
    expect((await req('GET', '/api/v1/payments/withdrawal-check', { token: p.token })).json()).toMatchObject({ lockedCents: 0, availableCents: 400 });
  });

  it('real money and unchecked money in one balance: unchecked is spent first and its share of winnings is taken on reject', async () => {
    await enable();
    const p = await player();
    await req('POST', `/api/admin/players/${p.id}/wallet`, { token: owner, body: { type: 'deposit', amountUsd: 10, note: 'cash', requestId: `r-${++seq}-${Date.now()}` } });
    const d = (await submit(p.token, 'MP2412.1530.CCCCC1', 10)).json();
    const m = await match();
    await bet(p.token, m.selectionId, 15); // $10 unchecked + $5 real
    expect(await dep(d.id)).toMatchObject({ locked_cents: '0', spent_cents: '1000' });
    await finish(m.eventId, true); // pays $30: $20 belongs to the unchecked deposit
    expect(await dep(d.id)).toMatchObject({ locked_cents: '2000' });
    expect(await balance(p.id)).toBe(3500);
    await reject(d.id);
    expect(await balance(p.id)).toBe(1500);
    expect((await req('GET', '/api/v1/payments/withdrawal-check', { token: p.token })).json().availableCents).toBe(1500);
    expect(await ledgerSum()).toBe(0);
  });

  it('a bet still open when the deposit is rejected gives its winnings back when it wins; agents earn nothing on it', async () => {
    await enable();
    const p = await player();
    const d = (await submit(p.token, 'MP2412.1530.DDDDD1', 5)).json();
    const m = await match();
    await bet(p.token, m.selectionId, 5);
    expect((await reject(d.id)).json().reversedCents).toBe(0);
    await finish(m.eventId, true); // pays $10, all from the rejected deposit
    expect(await balance(p.id)).toBe(0);
    expect(await dep(d.id)).toMatchObject({ reversed_cents: '1000' });
    expect(await ledgerSum()).toBe(0);
  });

  it('staff save several EcoCash numbers and pick the one players pay to', async () => {
    const put = (body: object) => req('PUT', '/api/admin/manual-deposits/settings', { token: owner, body: { ...SETTINGS, ...body } });
    const numbers = [
      { number: '0771234567', accountName: 'BetPro Star' },
      { number: '078 222 3333', accountName: 'BetPro Two' },
    ];
    expect((await put({ number: '0782223333', numbers })).statusCode).toBe(200);
    const p = await player();
    expect((await req('GET', '/api/v1/manual-deposits', { token: p.token })).json()).toMatchObject({ number: '0782223333', accountName: 'BetPro Two' });
    const saved = (await req('GET', '/api/admin/manual-deposits/settings', { token: owner })).json();
    expect(saved.numbers).toEqual([{ number: '0771234567', accountName: 'BetPro Star' }, { number: '0782223333', accountName: 'BetPro Two' }]);
    // An SMS to the previous number still passes the receiver check.
    const d = (await submit(p.token, 'MP2412.1530.NUMB01', 10)).json();
    expect(d.creditedEarly).toBe(true);
    const [row] = await handle.sql`select receiving_number, checks from manual_deposits where id = ${d.id}`;
    expect(row!.receiving_number).toBe('0782223333');
    expect((row!.checks as { key: string; ok: boolean }[]).find((c) => c.key === 'receiver')!.ok).toBe(true);
    // Switch back.
    expect((await put({ number: '0771234567', numbers })).statusCode).toBe(200);
    expect((await req('GET', '/api/v1/manual-deposits', { token: p.token })).json().number).toBe('0771234567');
    expect((await put({ number: '0771234567', numbers: [{ number: '0711234567', accountName: 'x' }] })).json().reason).toBe('bad_number');
  });

  it('casino games cannot be played with unchecked deposit money until staff approve it', async () => {
    await enable();
    const p = await player();
    const d = (await submit(p.token, 'MP2412.1530.CASIN1', 10)).json();
    const wallet = app.get(WalletService);
    const svc = app.get(ManualDepositsService);
    const playerAcc = await wallet.playerAccountId(p.id);
    const house = await wallet.systemAccountId('house');
    const stake = (ref: string, cents: number) =>
      wallet.transfer({ kind: 'stake', reference: `casino:test:${ref}`, fromAccountId: playerAcc, toAccountId: house, amountCents: cents }).then(
        () => 'ok',
        (e: { response?: { reason?: string } }) => e.response?.reason ?? 'error',
      );
    expect(await svc.casinoPlayableCents(p.id)).toBe(0);
    expect(await stake('1', 100)).toBe('unverified_funds');
    expect(await balance(p.id)).toBe(1000);
    // Sports betting with it is still fine.
    const m = await match();
    expect((await bet(p.token, m.selectionId, 2)).statusCode).toBe(201);
    expect((await approve(d.id)).statusCode).toBe(200);
    expect(await svc.casinoPlayableCents(p.id)).toBe(800);
    expect(await stake('2', 100)).toBe('ok');
    expect(await balance(p.id)).toBe(700);
  });

  it('after a rejection, or when the SMS does not match, deposits wait for approval before they are credited', async () => {
    await enable();
    const p = await player();
    const noRef = (await submit(p.token, 'MP2412.1530.EEEEE1', 5, 'You have sent USD 5.00 to 0771234567 thank you for using EcoCash')).json();
    expect(noRef).toMatchObject({ creditedEarly: false, lockedCents: 0 });
    expect(await balance(p.id)).toBe(0);
    await reject(noRef.id);
    const next = (await submit(p.token, 'MP2412.1530.EEEEE2', 5)).json();
    expect(next.creditedEarly).toBe(false);
    expect(await balance(p.id)).toBe(0);
    await approve(next.id);
    expect(await balance(p.id)).toBe(500);
    expect((await req('GET', '/api/v1/payments/withdrawal-check', { token: p.token })).json().availableCents).toBe(500);
    // Limits: too many waiting at once.
    await submit(p.token, 'MP2412.1530.EEEEE3', 1);
    await submit(p.token, 'MP2412.1530.EEEEE4', 1);
    await submit(p.token, 'MP2412.1530.EEEEE5', 1);
    expect((await submit(p.token, 'MP2412.1530.EEEEE6', 1)).json().reason).toBe('too_many_pending');
    // Staff see it with the player's history; actions are in the audit log.
    const list = (await req('GET', '/api/admin/manual-deposits?status=pending', { token: owner })).json();
    expect(list.pending).toBe(3);
    expect(list.data[0]).toMatchObject({ playerRejected: 1, playerApproved: 1 });
    expect((await handle.sql`select action from admin_audit_log where action like 'manual_deposit%' order by id`).map((r) => r.action)).toEqual([
      'manual_deposits.settings',
      'manual_deposit.reject',
      'manual_deposit.approve',
    ]);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { activeDaysIn, monthEarnings, PartnerInvestmentsService } from '../src/finance/partner-investments.module';
import { addDays, addMonths, daysInMonth } from '../src/finance/finance.module';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let owner: string;
let admin: string;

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
  vi.restoreAllMocks();
  await handle.sql`truncate partner_withdrawals, partner_earnings, partner_enquiries, partner_packages, business_entries, business_partners, notifications, user_sessions, users,
    admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.sql`delete from app_settings where key = 'partner_rules'`;
  const pw = await hashPassword('owner-pass-123456');
  await handle.db.insert(adminUsers).values([{ email: 'owner@example.com', passwordHash: pw, role: 'owner' }, { email: 'ops@example.com', passwordHash: pw, role: 'admin' }]);
  owner = (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token;
  admin = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'owner-pass-123456' } })).json().token;
});

async function player(phone: string) {
  const r = await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Rudo Partner' } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().token as string;
}
const pkgBody = (over: object = {}) => ({ name: 'Silver', description: 'One year', investmentCents: 100_000, ownershipPercent: 10, capitalReturnable: true, maxDailyEarningsCents: 500, durationDays: 90, ...over });

/** A package request from a logged-in player, approved by the owner. */
async function joinPackage(token: string, phone: string, packageId: number) {
  const sent = await req('POST', '/api/v1/partner-enquiries', { token, body: { fullName: 'Rudo Partner', phone, kind: 'investor', message: 'I would like to join this package', packageId } });
  expect(sent.statusCode, sent.body).toBe(201);
  const ok = await req('POST', `/api/admin/partner-investments/requests/${sent.json().id}/approve`, { token: owner, body: { confirmed: true } });
  expect(ok.statusCode, ok.body).toBe(200);
  return ok.json() as { partnerId: number; renewed: boolean; linked: boolean };
}

describe('partner earnings maths', () => {
  it('counts only the days inside the earning period', () => {
    expect(activeDaysIn('2026-03', '2026-01-10', null)).toBe(31);
    expect(activeDaysIn('2026-03', '2026-03-10', null)).toBe(22);
    expect(activeDaysIn('2026-03', '2026-03-10', '2026-03-19')).toBe(10);
    expect(activeDaysIn('2026-03', '2026-04-01', null)).toBe(0);
    expect(activeDaysIn('2026-03', '2026-01-01', '2026-02-28')).toBe(0);
    expect(activeDaysIn('2026-03', '2026-01-01', null, '2026-03-05')).toBe(5);
  });

  it('shares profit after losses are made up, for the active days, never above the daily maximum', () => {
    // A loss month gives nothing and carries the loss forward.
    expect(monthEarnings({ netCents: -50_000, lossBroughtCents: 0, ownershipBp: 1000, activeDays: 30, monthDays: 30, maxDailyCents: null })).toEqual({ shareCents: 0, earnedCents: 0, lossCarriedCents: 50_000 });
    // The loss is taken off the next profit first.
    expect(monthEarnings({ netCents: 80_000, lossBroughtCents: 50_000, ownershipBp: 1000, activeDays: 30, monthDays: 30, maxDailyCents: null })).toEqual({ shareCents: 3000, earnedCents: 3000, lossCarriedCents: 0 });
    // Half the month in the period → half the share; the daily maximum caps it.
    expect(monthEarnings({ netCents: 100_000, lossBroughtCents: 0, ownershipBp: 1000, activeDays: 15, monthDays: 30, maxDailyCents: null }).earnedCents).toBe(5000);
    expect(monthEarnings({ netCents: 100_000, lossBroughtCents: 0, ownershipBp: 1000, activeDays: 15, monthDays: 30, maxDailyCents: 200 })).toMatchObject({ shareCents: 5000, earnedCents: 3000 });
    // Outside the period: nothing, and the loss stays as it was.
    expect(monthEarnings({ netCents: 100_000, lossBroughtCents: 700, ownershipBp: 1000, activeDays: 0, monthDays: 30, maxDailyCents: null })).toEqual({ shareCents: 0, earnedCents: 0, lossCarriedCents: 700 });
  });
});

describe('partner investments', () => {
  it('packages are owner-only; active ones are shown on the website', async () => {
    expect((await req('POST', '/api/admin/partner-investments/packages', { token: admin, body: pkgBody() })).statusCode).toBe(403);
    const a = await req('POST', '/api/admin/partner-investments/packages', { token: owner, body: pkgBody() });
    expect(a.statusCode, a.body).toBe(201);
    await req('POST', '/api/admin/partner-investments/packages', { token: owner, body: pkgBody({ name: 'Hidden', active: false }) });
    const pub = (await req('GET', '/api/v1/partner-packages')).json().data;
    expect(pub).toHaveLength(1);
    expect(pub[0]).toMatchObject({ name: 'Silver', investmentCents: 100_000, ownershipBp: 1000, capitalReturnable: true, maxDailyEarningsCents: 500, durationDays: 90 });
    expect((await req('PATCH', `/api/admin/partner-investments/packages/${a.json().id}`, { token: owner, body: pkgBody({ name: 'Silver plus' }) })).json().name).toBe('Silver plus');
    expect((await req('DELETE', `/api/admin/partner-investments/packages/${a.json().id}`, { token: owner })).statusCode).toBe(200);
    expect((await req('GET', '/api/v1/partner-packages')).json().data).toHaveLength(0);
  });

  it('approving a package request makes them a partner with a dashboard, an earning period and their investment recorded', async () => {
    const pkg = (await req('POST', '/api/admin/partner-investments/packages', { token: owner, body: pkgBody() })).json();
    const token = await player('+263771900101');
    expect((await req('GET', '/api/v1/partner', { token })).statusCode).toBe(403);
    expect((await req('GET', '/api/v1/me', { token })).json().isPartner).toBe(false);

    const sent = await req('POST', '/api/v1/partner-enquiries', { token, body: { fullName: 'Rudo Partner', phone: '+263771900101', kind: 'investor', message: 'I would like to join this package', packageId: pkg.id } });
    const list = (await req('GET', '/api/admin/partner-investments', { token: owner })).json();
    expect(list.packageRequests[0]).toMatchObject({ id: sent.json().id, packageName: 'Silver' });
    // The owner must confirm the agreement is signed and the money received.
    expect((await req('POST', `/api/admin/partner-investments/requests/${sent.json().id}/approve`, { token: owner, body: {} })).statusCode).toBe(400);
    const ok = (await req('POST', `/api/admin/partner-investments/requests/${sent.json().id}/approve`, { token: owner, body: { confirmed: true } })).json();
    expect(ok).toMatchObject({ renewed: false, linked: true });
    expect((await req('POST', `/api/admin/partner-investments/requests/${sent.json().id}/approve`, { token: owner, body: { confirmed: true } })).json().reason).toBe('already_decided');

    expect((await req('GET', '/api/v1/me', { token })).json().isPartner).toBe(true);
    const d = (await req('GET', '/api/v1/partner', { token })).json();
    expect(d).toMatchObject({
      packageName: 'Silver',
      ownershipBp: 1000,
      capitalReturnable: true,
      maxDailyEarningsCents: 500,
      earningsStart: today(),
      earningsUntil: addDays(today(), 89),
      daysLeft: 90,
      expired: false,
      investedCents: 100_000,
      capitalInBusinessCents: 100_000,
      capitalAvailableCents: 0,
      nextUnlockOn: expect.any(String),
      earnedCents: 0,
      rules: { earningsWithdrawalsPerMonth: 1, capitalLockMonths: 6, capitalNoticeDays: 30, minWithdrawalCents: 1000, earningsWithdrawalDay: 24, approverEmail: 'betprostar@gmail.com' },
      withdrawalDay: 24,
      daily: [],
    });
    // The investment shows in Business finance against the partner.
    const fin = (await req('GET', '/api/admin/finance?period=all_time', { token: owner })).json();
    expect(fin.partners[0]).toMatchObject({ name: 'Rudo Partner', accountPhone: '+263771900101', packageName: 'Silver', capitalCents: 100_000, expired: false });
  });

  it('works out each day automatically: their % of the day\'s site profit, never above the daily maximum, nothing on a loss', async () => {
    const pkg = (await req('POST', '/api/admin/partner-investments/packages', { token: owner, body: pkgBody({ maxDailyEarningsCents: 50, durationDays: null }) })).json();
    const token = await player('+263771900102');
    const { partnerId } = await joinPackage(token, '+263771900102', pkg.id);
    const [d3, d2, d1] = [addDays(today(), -3), addDays(today(), -2), addDays(today(), -1)];
    await handle.sql`update business_partners set earnings_start = ${d3}::date where id = ${partnerId}`;
    const profit: Record<string, number> = { [d3]: -5_000, [d2]: 80_000, [d1]: 300, [today()]: 1_000 };
    const svc = app.get(PartnerInvestmentsService);
    vi.spyOn(svc, 'dayProfit').mockImplementation(async (day: string) => profit[day] ?? 0);

    expect(await svc.runEarnings()).toEqual({ added: 3 });
    expect(await svc.runEarnings()).toEqual({ added: 0 });
    const d = (await req('GET', '/api/v1/partner', { token })).json();
    // 10% each day: a loss earns 0; $800 profit → $80 share, capped at $0.50; $3 profit → $0.30.
    expect(d.daily.map((x: { day: string; profitCents: number; shareCents: number; earnedCents: number }) => [x.day, x.profitCents, x.shareCents, x.earnedCents])).toEqual([
      [d1, 300, 30, 30],
      [d2, 80_000, 8_000, 50],
      [d3, -5_000, 0, 0],
    ]);
    expect(d.earnedCents).toBe(80);
    expect(d.today).toEqual({ day: today(), estimateCents: 50 });
    // The owner sees every day too.
    const ov = (await req('GET', '/api/admin/partner-investments', { token: owner })).json();
    expect(ov.daily.filter((x: { partnerId: number }) => x.partnerId === partnerId)).toHaveLength(3);
    expect(ov.totals.earnedCents).toBe(80);
    const [{ n }] = (await handle.sql<{ n: number }[]>`select count(*)::int as n from notifications where kind = 'partner' and title = 'New partner earnings'`) as unknown as [{ n: number }];
    expect(n).toBe(1);
  });

  it('withdrawal rules: minimum, once a month for earnings, capital locked then paid after notice; owner pays or rejects', async () => {
    const pkg = (await req('POST', '/api/admin/partner-investments/packages', { token: owner, body: pkgBody({ maxDailyEarningsCents: null }) })).json();
    const token = await player('+263771900103');
    const { partnerId } = await joinPackage(token, '+263771900103', pkg.id);
    await handle.sql`insert into partner_earnings (partner_id, month, net_profit_cents, ownership_bp, active_days, share_cents, earned_cents) values (${partnerId}, '2020-01', 100000, 1000, 31, 10000, 10000)`;
    const ask = (body: object) => req('POST', '/api/v1/partner/withdrawals', { token, body });
    // Earnings can be asked for only on the set day of the month (the 24th by default).
    const dayNow = Number(today().slice(8, 10));
    const rules = { earningsWithdrawalsPerMonth: 1, capitalLockMonths: 6, capitalNoticeDays: 30, minWithdrawalCents: 1000 };
    await req('PUT', '/api/admin/partner-investments/rules', { token: owner, body: { ...rules, earningsWithdrawalDay: dayNow === 1 ? 2 : 1 } });
    const wrongDay = await ask({ kind: 'earnings', amountCents: 2000 });
    expect(wrongDay.json()).toMatchObject({ reason: 'withdrawal_day' });
    await req('PUT', '/api/admin/partner-investments/rules', { token: owner, body: { ...rules, earningsWithdrawalDay: 0 } });

    expect((await ask({ kind: 'earnings', amountCents: 500 })).json().reason).toBe('below_minimum');
    expect((await ask({ kind: 'earnings', amountCents: 10_001 })).json().reason).toBe('over_available');
    const e = await ask({ kind: 'earnings', amountCents: 6000 });
    expect(e.statusCode, e.body).toBe(201);
    expect(e.json().payableOn).toBe(today());
    expect((await ask({ kind: 'earnings', amountCents: 1000 })).json().reason).toBe('monthly_limit');

    // Invested today: locked for 6 months.
    expect((await ask({ kind: 'capital', amountCents: 1000 })).json().reason).toBe('capital_locked');
    await handle.sql`update business_entries set occurred_on = occurred_on - interval '7 months' where partner_id = ${partnerId} and kind = 'investment'`;
    const c = await ask({ kind: 'capital', amountCents: 40_000 });
    expect(c.statusCode, c.body).toBe(201);
    expect(c.json().payableOn).toBe(addDays(today(), 30));
    expect((await req('GET', '/api/v1/partner', { token })).json()).toMatchObject({ capitalAvailableCents: 60_000, pendingCapitalCents: 40_000, earningsAvailableCents: 4000 });

    // The owner pays the earnings (recorded in the books) and rejects the capital request.
    expect((await req('POST', `/api/admin/partner-investments/withdrawals/${e.json().id}/paid`, { token: admin })).statusCode).toBe(403);
    expect((await req('POST', `/api/admin/partner-investments/withdrawals/${e.json().id}/paid`, { token: owner })).statusCode).toBe(200);
    expect((await req('POST', `/api/admin/partner-investments/withdrawals/${e.json().id}/paid`, { token: owner })).json().reason).toBe('already_decided');
    expect((await req('POST', `/api/admin/partner-investments/withdrawals/${c.json().id}/reject`, { token: owner, body: { reason: 'Please wait for the quarter end' } })).statusCode).toBe(200);
    const d = (await req('GET', '/api/v1/partner', { token })).json();
    expect(d).toMatchObject({ paidOutCents: 6000, earningsAvailableCents: 4000, capitalAvailableCents: 100_000, pendingCapitalCents: 0 });
    expect(d.requests.map((r: { kind: string; status: string }) => `${r.kind}:${r.status}`)).toEqual(['capital:rejected', 'earnings:paid']);
    const [entry] = await handle.sql<{ kind: string; amount_cents: string }[]>`select kind, amount_cents from business_entries where kind = 'distribution'`;
    expect(entry).toMatchObject({ kind: 'distribution', amount_cents: '6000' });
    const [{ n }] = (await handle.sql<{ n: number }[]>`select count(*)::int as n from notifications where kind = 'partner' and title like 'Your partner withdrawal%'`) as unknown as [{ n: number }];
    expect(n).toBe(2);
  });

  it('only the approver login (betprostar@gmail.com) pays or rejects partner withdrawals', async () => {
    const pkg = (await req('POST', '/api/admin/partner-investments/packages', { token: owner, body: pkgBody({ maxDailyEarningsCents: null }) })).json();
    const token = await player('+263771900109');
    const { partnerId } = await joinPackage(token, '+263771900109', pkg.id);
    await handle.sql`insert into partner_daily_earnings (partner_id, day, profit_cents, share_bp, share_cents, earned_cents) values (${partnerId}, current_date - 1, 100000, 1000, 10000, 10000)`;
    const rules = { earningsWithdrawalsPerMonth: 1, capitalLockMonths: 6, capitalNoticeDays: 30, minWithdrawalCents: 1000, earningsWithdrawalDay: 0 };
    await req('PUT', '/api/admin/partner-investments/rules', { token: owner, body: rules });
    const w = (await req('POST', '/api/v1/partner/withdrawals', { token, body: { kind: 'earnings', amountCents: 5000 } })).json();
    // The approver login exists: another owner is refused.
    await handle.db.insert(adminUsers).values({ email: 'betprostar@gmail.com', passwordHash: await hashPassword('approver-pass-123456'), role: 'owner' });
    const approver = (await req('POST', '/api/admin/auth/login', { body: { email: 'betprostar@gmail.com', password: 'approver-pass-123456' } })).json().token;
    const refused = await req('POST', `/api/admin/partner-investments/withdrawals/${w.id}/paid`, { token: owner });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ reason: 'not_approver', message: 'Only betprostar@gmail.com can approve partner withdrawals.' });
    expect((await req('POST', `/api/admin/partner-investments/withdrawals/${w.id}/paid`, { token: approver })).statusCode).toBe(200);
    const ov = (await req('GET', '/api/admin/partner-investments', { token: approver })).json();
    expect(ov.withdrawals.find((x: { id: number }) => x.id === w.id)).toMatchObject({ status: 'paid', decidedBy: 'betprostar@gmail.com' });
    await handle.sql`delete from admin_sessions where admin_id in (select id from admin_users where email = 'betprostar@gmail.com')`;
    await handle.sql`update partner_withdrawals set decided_by_admin_id = null`;
    await handle.sql`delete from admin_audit_log where admin_id in (select id from admin_users where email = 'betprostar@gmail.com')`;
    await handle.sql`delete from admin_users where email = 'betprostar@gmail.com'`;
  });

  it('capital is not returned when the package says so', async () => {
    const pkg = (await req('POST', '/api/admin/partner-investments/packages', { token: owner, body: pkgBody({ capitalReturnable: false }) })).json();
    const token = await player('+263771900104');
    const { partnerId } = await joinPackage(token, '+263771900104', pkg.id);
    await handle.sql`update business_entries set occurred_on = occurred_on - interval '7 months' where partner_id = ${partnerId}`;
    expect((await req('POST', '/api/v1/partner/withdrawals', { token, body: { kind: 'capital', amountCents: 1000 } })).json().reason).toBe('capital_not_returnable');
    expect((await req('GET', '/api/v1/partner', { token })).json()).toMatchObject({ capitalReturnable: false, capitalAvailableCents: 0 });
  });

  it('when the earning period ends the share is freed; subscribing again starts a new period', async () => {
    const pkg = (await req('POST', '/api/admin/partner-investments/packages', { token: owner, body: pkgBody({ ownershipPercent: 60, durationDays: 30 }) })).json();
    const token = await player('+263771900105');
    const { partnerId } = await joinPackage(token, '+263771900105', pkg.id);
    // 60% is taken while the period runs.
    expect((await req('POST', '/api/admin/finance/partners', { token: owner, body: { name: 'Other', ownershipPercent: 50 } })).json().reason).toBe('ownership_over_100');

    await handle.sql`update business_partners set earnings_start = ${addDays(today(), -40)}::date, earnings_until = ${addDays(today(), -11)}::date where id = ${partnerId}`;
    let d = (await req('GET', '/api/v1/partner', { token })).json();
    expect(d).toMatchObject({ expired: true, daysLeft: null, thisMonth: { estimateCents: 0 } });
    expect((await req('POST', '/api/admin/finance/partners', { token: owner, body: { name: 'Other', ownershipPercent: 50 } })).statusCode).toBe(201);
    await req('DELETE', '/api/admin/finance/partners/2', { token: owner });

    const again = await joinPackage(token, '+263771900105', pkg.id);
    expect(again).toMatchObject({ partnerId, renewed: true });
    d = (await req('GET', '/api/v1/partner', { token })).json();
    expect(d).toMatchObject({ expired: false, earningsStart: today(), earningsUntil: addDays(today(), 29), investedCents: 200_000 });

    // Renewing before the end adds the new period after the current one.
    await joinPackage(token, '+263771900105', pkg.id);
    expect((await req('GET', '/api/v1/partner', { token })).json()).toMatchObject({ earningsStart: today(), earningsUntil: addDays(today(), 59) });
  });

  it('rules can be changed by the owner only', async () => {
    const body = { earningsWithdrawalsPerMonth: 2, capitalLockMonths: 3, capitalNoticeDays: 14, minWithdrawalCents: 2000, earningsWithdrawalDay: 24, approverEmail: 'betprostar@gmail.com' };
    expect((await req('PUT', '/api/admin/partner-investments/rules', { token: admin, body })).statusCode).toBe(403);
    expect((await req('PUT', '/api/admin/partner-investments/rules', { token: owner, body })).statusCode).toBe(200);
    expect((await req('GET', '/api/admin/partner-investments', { token: owner })).json().rules).toEqual(body);
  });
});

import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const PHONE = '+263771238811';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

const clean = () =>
  withDb(async (h) => {
    await h.sql`truncate partner_withdrawals, partner_daily_earnings, partner_earnings, partner_enquiries, partner_packages, business_entries, business_partners restart identity cascade`;
    await h.sql`delete from app_settings where key = 'partner_rules'`;
  });

test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  await clean();
  await withDb(async (h) => {
    await h.sql`delete from admin_users where email = 'invest-boss@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'invest-boss@betpro.test', passwordHash: await hashPassword('invest-pass-1234'), role: 'owner' });
    await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Rudo Investor', passwordHash: await hashPassword('partnerpass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active' } });
  });
});
test.afterAll(({}, info) => (info.project.name === 'desktop' ? clean() : undefined));

async function owner(page: Page, path: string) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('invest-boss@betpro.test');
  await page.getByLabel('Password').fill('invest-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goto(`${ADMIN}${path}`);
}

async function playerLogin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771238811');
  await page.getByLabel('Password', { exact: true }).fill('partnerpass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
}

test('the owner adds a package; a player requests it and the owner approves it', async ({ page, browser }) => {
  await owner(page, '/partner-investments');
  await expect(page.getByRole('heading', { name: 'Partner investments' })).toBeVisible();
  const form = page.getByTestId('package-form-new');
  await form.getByLabel('Package name').fill('Gold');
  await form.getByLabel('Investment ($)').fill('500');
  await form.getByLabel('Share of net profit (%)').fill('5');
  await form.getByLabel('Earning period (days)').fill('180');
  await form.getByLabel('Capital back?').selectOption('no');
  await form.getByLabel('Most earnings per day ($)').fill('20');
  await form.getByRole('button', { name: 'Add package' }).click();
  await expect(page.getByTestId('package-Gold')).toContainText('$500.00 for 5% of the net profit · 180 days · capital back: no · max $20.00/day');

  const visitor = await browser.newPage();
  await playerLogin(visitor);
  await visitor.goto('/partners');
  const card = visitor.getByTestId('partner-package').filter({ hasText: 'Gold' });
  await expect(card).toContainText('$500.00');
  await expect(card).toContainText('180 days');
  await card.getByRole('link', { name: 'Request this package' }).click();
  await expect(visitor.getByTestId('chosen-package')).toHaveText('Package: Gold');
  await visitor.getByLabel('Tell us about yourself and your idea').fill('I would like the Gold package please.');
  await visitor.getByLabel(/I understand this is only a request to talk/).check();
  await visitor.getByRole('button', { name: 'Send my request' }).click();
  await expect(visitor.getByRole('status').filter({ hasText: 'we have your request' })).toBeVisible();

  await page.reload();
  const request = page.getByTestId('package-request').filter({ hasText: 'Rudo Investor' });
  await expect(request).toContainText('Gold');
  await expect(request.getByLabel('Money received ($)')).toHaveValue('500');
  await request.getByLabel('The agreement is signed and I received this money.').check();
  await request.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Partner added and the investment recorded.' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('table', { name: 'Partner balances' })).toContainText('Rudo Investor');
  await expect(page.getByRole('table', { name: 'Partner balances' })).toContainText('Not returnable');
  await visitor.close();
});

test('the partner sees their dashboard, asks for earnings and the owner pays', async ({ page, browser }) => {
  // A finished month already worked out for them.
  await withDb(async (h) => {
    await h.sql`insert into partner_earnings (partner_id, month, net_profit_cents, ownership_bp, active_days, share_cents, earned_cents) values (1, '2020-01', 200000, 500, 31, 10000, 10000)`;
    // A finished day: 5% of $500 profit = $25, capped at their $20 daily maximum.
    await h.sql`insert into partner_daily_earnings (partner_id, day, profit_cents, share_bp, share_cents, earned_cents) values (1, current_date - 1, 50000, 500, 2500, 2000)`;
    // Earnings may be asked for on any day in this test (the default is the 24th).
    await h.sql`insert into app_settings (key, value) values ('partner_rules', '{"earningsWithdrawalsPerMonth":1,"capitalLockMonths":6,"capitalNoticeDays":30,"minWithdrawalCents":1000,"earningsWithdrawalDay":0}'::jsonb) on conflict (key) do update set value = excluded.value`;
  });
  await playerLogin(page);
  await page.getByRole('link', { name: 'Partner dashboard' }).first().click();
  await expect(page.getByRole('heading', { name: 'Partner dashboard' })).toBeVisible();
  await expect(page.getByTestId('partner-invested')).toContainText('$500.00');
  await expect(page.getByTestId('partner-invested')).toContainText('Not returned (your agreement)');
  await expect(page.getByTestId('partner-period')).toContainText('180 days left');
  await expect(page.getByTestId('partner-available')).toContainText('$120.00');
  await expect(page.getByTestId('partner-rules')).toContainText('Earnings can be asked for once a month');
  await expect(page.getByTestId('partner-rules')).toContainText('You earn at most $20.00 per day');
  await expect(page.getByRole('table', { name: 'Monthly earnings' })).toContainText('$100.00');
  const daily = page.getByRole('table', { name: 'Daily earnings' });
  await expect(daily.getByTestId('partner-day')).toHaveCount(1);
  await expect(daily).toContainText('$500.00');
  await expect(daily).toContainText('$20.00');
  await expect(page.getByTestId('partner-today')).toBeVisible();

  // Below the $10 minimum the browser does not even send it.
  await expect(page.getByLabel('Amount ($)')).toHaveAttribute('min', '10');
  await page.getByLabel('Amount ($)').fill('60');
  await page.getByRole('button', { name: 'Ask for withdrawal' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Request sent.' })).toBeVisible();
  await expect(page.getByTestId('partner-request-row')).toContainText('Waiting');
  await expect(page.getByTestId('partner-available')).toContainText('$60.00');

  const boss = await browser.newPage();
  await owner(boss, '/partner-investments');
  await expect(boss.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Partner investments/ })).toContainText('1');
  const row = boss.getByTestId('partner-withdrawal').filter({ hasText: 'Rudo Investor' });
  await expect(row).toContainText('$60.00');
  await row.getByRole('button', { name: 'Mark paid' }).click();
  await expect(boss.getByTestId('partner-withdrawal').filter({ hasText: 'Rudo Investor' })).toContainText('Paid');
  await boss.close();

  await page.reload();
  await expect(page.getByTestId('partner-request-row')).toContainText('Paid');
});

test('Revenue share in the admin menu: live today, each partner\'s %, daily maximum and day by day', async ({ page }) => {
  await owner(page, '/');
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Revenue share' }).click();
  await expect(page.getByRole('heading', { name: 'Revenue share' })).toBeVisible();
  await expect(page.getByTestId('rs-profit')).toHaveText(/^-?\$[\d,]+\.\d\d$/);
  await expect(page.getByTestId('rs-today')).toHaveText(/^\$[\d,]+\.\d\d$/);
  const row = page.getByTestId('rs-partner').filter({ hasText: 'Rudo Investor' });
  await expect(row).toContainText('5%');
  await expect(row).toContainText('$20.00');
  await expect(page.getByRole('table', { name: 'Revenue share by day' })).toContainText('Rudo Investor');
});

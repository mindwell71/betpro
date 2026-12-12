import { expect, test, type Page } from '@playwright/test';
import { adminUsers } from '@betpro/db';
import { hashPassword } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Admin finance covered on desktop');

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.sql`truncate business_entries, business_partners restart identity cascade`;
    await h.sql`delete from admin_users where email in ('boss@betpro.test', 'staff@betpro.test')`;
    const pw = await hashPassword('boss-pass-12345');
    await h.db.insert(adminUsers).values([{ email: 'boss@betpro.test', passwordHash: pw, role: 'owner' }, { email: 'staff@betpro.test', passwordHash: pw, role: 'admin' }]);
  });
});
test.afterAll(() => withDb((h) => h.sql`truncate business_entries, business_partners restart identity cascade`));

async function login(page: Page, email: string) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('boss-pass-12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

const tile = (page: Page, label: string) => page.getByTestId(`tile-${label}`);

test('the owner records money invested and expenses; net profit is betting profit minus expenses', async ({ page }) => {
  await login(page, 'boss@betpro.test');
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Business finance' }).click();
  await expect(page.getByRole('heading', { name: 'Business finance' })).toBeVisible();
  const betting = Number((await tile(page, 'Betting profit').innerText()).replace(/[^0-9.-]/g, ''));

  await page.getByLabel('Type').selectOption('investment');
  await page.getByLabel('Category').fill('Owner capital');
  await page.getByLabel('Amount ($)').fill('5000');
  await page.getByLabel('Note (optional)').fill('Start-up capital');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('status')).toContainText('$5,000.00 invested');

  await page.getByLabel('Type').selectOption('expense');
  await page.getByLabel('Category').fill('Rent');
  await page.getByLabel('Amount ($)').fill('300');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('status')).toContainText('Expense of $300.00 saved');
  await page.getByLabel('Category').fill('Sports data feed');
  await page.getByLabel('Amount ($)').fill('150');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('status')).toContainText('Expense of $150.00 saved');

  await expect(tile(page, 'Money invested')).toHaveText('$5,000.00');
  await expect(tile(page, 'Expenses')).toContainText('450.00');
  const net = Number((await tile(page, 'Net profit').innerText()).replace(/[^0-9.-]/g, ''));
  expect(Math.round((betting - 450) * 100)).toBe(Math.round(net * 100));
  await expect(page.getByText('Expenses by category')).toBeVisible();
  const rows = page.getByRole('row');
  await expect(rows.filter({ hasText: 'Start-up capital' })).toContainText('+$5,000.00');

  // Deleting an expense puts it back.
  await rows.filter({ hasText: 'Sports data feed' }).getByRole('button', { name: 'Delete' }).click();
  await expect(tile(page, 'Expenses')).toContainText('300.00');
});

test('the owner records partners, their capital and profit paid out to them', async ({ page }) => {
  await login(page, 'boss@betpro.test');
  await page.goto(`${ADMIN}/finance?period=all_time`);
  await page.getByText('Add a partner').click();
  await page.getByLabel('Partner name').fill('Tendai');
  await page.getByLabel('Owns (%)').fill('60');
  await page.getByRole('button', { name: 'Add partner' }).click();
  await expect(page.getByTestId('partner-Tendai')).toContainText('60%');

  await page.getByLabel('Type').selectOption('investment');
  await page.getByLabel('Partner (optional)').selectOption({ label: 'Tendai' });
  await page.getByLabel('Category').fill('Partner capital');
  await page.getByLabel('Amount ($)').fill('1000');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('status').first()).toContainText('$1,000.00 invested');
  await expect(page.getByTestId('partner-Tendai')).toContainText('$1,000.00');

  await page.getByLabel('Type').selectOption('distribution');
  await page.locator('select[name="partnerId"]').selectOption({ label: 'Tendai' });
  await page.getByLabel('Category').fill('Profit share');
  await page.getByLabel('Amount ($)').fill('25');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('status').first()).toContainText('Profit paid out $25.00');
  await expect(page.getByRole('row').filter({ hasText: 'Profit paid out' })).toContainText('−$25.00');
  await expect(page.getByText('Profit paid out to partners')).toBeVisible();
});

test('other staff do not see the business books', async ({ page }) => {
  await login(page, 'staff@betpro.test');
  await expect(page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Business finance' })).toHaveCount(0);
  await page.goto(`${ADMIN}/finance`);
  await expect(page.getByText('Only the owner can see the business books.')).toBeVisible();
});

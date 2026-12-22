import { expect, test, type Page } from '@playwright/test';
import { adminUsers } from '@betpro/db';
import { hashPassword } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Settings flow covered on desktop');

const resetSettings = () => withDb((h) => h.sql`truncate app_settings`);

test.beforeAll(async () => {
  await clearFixtures();
  await insertSampleFixtures();
  await resetSettings();
  await withDb(async (h) => {
    await h.sql`delete from admin_users where email = 'settings@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'settings@betpro.test', passwordHash: await hashPassword('settings-pass-1'), role: 'admin' });
  });
});
// The API re-reads settings every 15 s; truncating here restores defaults for later test files.
test.afterAll(async ({ request }) => {
  await resetSettings();
  const token = (await (await request.post('http://localhost:4100/api/admin/auth/login', { data: { email: 'settings@betpro.test', password: 'settings-pass-1' } })).json()).token;
  await request.get('http://localhost:4100/api/admin/settings', { headers: { authorization: `Bearer ${token}` } }); // forces a refresh
});

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('settings@betpro.test');
  await page.getByLabel('Password').fill('settings-pass-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('staff change the limits and the rules; players see both right away', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Betting settings' }).click();
  await page.getByLabel('Minimum stake ($)').fill('2');
  await page.getByLabel('Free bet: maximum selections (teams)').fill('5');
  await page.getByLabel('Free bet: minimum total odds').fill('2');
  await expect(page.getByLabel(/commission/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('status')).toContainText('Settings saved');

  await page.goto('/rules');
  await expect(page.getByRole('heading', { name: 'Betting rules' })).toBeVisible();
  await expect(page.locator('article')).toContainText('Minimum stake per ticket: $2.00');
  await expect(page.locator('article')).toContainText('BetProStar takes nothing from your winnings');
  await expect(page.locator('article')).toContainText('A free-bet ticket can have up to 5 selections at odds of your choice (no minimum odds per selection) and needs total odds of at least 2.00');
  await expect(page.locator('article')).not.toContainText(/commission|keeps \d+%/i);

  await page.goto('/');
  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await expect(slip.getByText('Min stake is $2.00')).toBeVisible();
  await expect(slip).not.toContainText(/keeps|commission/i);
});

test('pausing betting shows players a clear message', async ({ page }) => {
  await adminLogin(page);
  await page.goto(`${ADMIN}/settings`);
  await page.getByLabel('Accept bets').uncheck();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Betting is paused' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByPlaceholder('Stake').fill('5');
  await expect(slip).toContainText('Betting is paused');

  await page.goto(`${ADMIN}/settings`);
  await page.getByRole('button', { name: 'Reset all to defaults' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Betting is paused' })).toHaveCount(0);
});

test('staff edit the rules text with placeholders, then reset it', async ({ page }) => {
  await adminLogin(page);
  await page.goto(`${ADMIN}/settings`);
  await page.getByLabel(/Betting rules/).fill('Our house rules. Smallest stake is {minStake} and the most you can win is {maxWin}.');
  await page.getByRole('button', { name: 'Save rules' }).click();
  await expect(page.getByRole('status')).toContainText('Rules saved');
  await page.goto('/rules');
  await expect(page.locator('article')).toContainText('Smallest stake is $0.50 and the most you can win is $5,000.00.');
  await page.goto(`${ADMIN}/settings`);
  await page.getByRole('button', { name: 'Reset to standard text' }).click();
  await expect(page.getByRole('status')).toContainText('Rules reset');
});

test('staff open Loss refunds, see the formula with a $3 cap, and change the settings', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Loss refunds' }).first().click();
  await expect(page.getByRole('heading', { name: 'Loss refunds' })).toBeVisible();
  await expect(page.getByText(/the player gets back \(total odds ÷ 25\) ÷ the losing match's odds, in dollars, up to \$3\.00/)).toBeVisible();
  await expect(page.getByLabel('Largest refund ($)')).toHaveValue('3');
  const ex = page.getByRole('table', { name: 'Refund examples' });
  await expect(ex.getByRole('row', { name: /100\.00 ÷ 25 ÷ 2\.00/ })).toContainText('$2.00');
  await expect(ex.getByRole('row', { name: /300\.00 ÷ 25 ÷ 2\.00/ })).toContainText('$3.00'); // $6.00 → largest refund
  await expect(ex.getByRole('row', { name: /300\.00 ÷ 25 ÷ 2\.00/ })).toContainText('largest refund');
  await expect(page.getByTestId('tile-Refunds, all time')).toHaveText('0');
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/refunds-admin.png`, fullPage: true });

  await page.getByLabel('Largest refund ($)').fill('5');
  await page.getByRole('button', { name: 'Save refund settings' }).click();
  await expect(page.getByRole('status')).toContainText('Refund settings saved');
  await page.reload();
  await expect(page.getByLabel('Largest refund ($)')).toHaveValue('5');
  await expect(page.getByRole('table', { name: 'Refund examples' }).getByRole('row', { name: /300\.00 ÷ 25 ÷ 2\.00/ })).toContainText('$5.00');

  // The Betting settings page points here instead of repeating the fields.
  await page.goto(`${ADMIN}/settings`);
  await expect(page.getByLabel('Largest refund ($)')).toHaveCount(0);
  await page.getByRole('link', { name: 'Loss refunds' }).last().click();
  await expect(page.getByRole('heading', { name: 'Loss refunds' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset to defaults' }).click();
  await expect(page.getByLabel('Largest refund ($)')).toHaveValue('3');
});

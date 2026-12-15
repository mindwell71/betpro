import { expect, test, type Page } from '@playwright/test';
import { adminUsers } from '@betpro/db';
import { hashPassword } from '../apps/api/src/common/password';
import { withDb } from './db';

const WEB = 'http://localhost:3100';
const ADMIN = 'http://localhost:3101/admin';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.sql`truncate partner_enquiries restart identity cascade`;
    await h.sql`delete from admin_users where email in ('partner-boss@betpro.test', 'partner-staff@betpro.test')`;
    const pw = await hashPassword('boss-pass-12345');
    await h.db.insert(adminUsers).values([{ email: 'partner-boss@betpro.test', passwordHash: pw, role: 'owner' }, { email: 'partner-staff@betpro.test', passwordHash: pw, role: 'admin' }]);
  });
});
test.afterAll(() => withDb((h) => h.sql`truncate partner_enquiries restart identity cascade`));

async function adminLogin(page: Page, email: string) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('boss-pass-12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('a visitor sends a partnership request from the website', async ({ page, isMobile }) => {
  await page.goto(WEB);
  await page.locator('footer').getByRole('link', { name: 'Become a partner' }).click();
  await expect(page.getByRole('heading', { name: 'Become a partner', level: 1 })).toBeVisible();
  await expect(page.getByTestId('partner-note')).toContainText('no money is taken here');

  const tag = isMobile ? 'M' : 'D';
  await page.getByLabel('Full name').fill(`Investor ${tag}`);
  await page.getByLabel('Phone number').fill(isMobile ? '0771 555 001' : '0771 555 002');
  await page.getByLabel('What are you interested in?').selectOption('investor');
  await page.getByLabel('Tell us about yourself and your idea').fill('I run a transport company and would like to invest.');
  await page.getByLabel(/I understand this is only a request to talk/).check();
  await page.getByRole('button', { name: 'Send my request' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'we have your request' })).toBeVisible();
});

test('only the owner sees partner requests in the admin panel', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Admin covered on desktop');
  await adminLogin(page, 'partner-staff@betpro.test');
  await expect(page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Partner requests/ })).toHaveCount(0);
  await page.goto(`${ADMIN}/partner-requests`);
  await expect(page.getByText('Only the owner can see partner requests.')).toBeVisible();

  await page.context().clearCookies();
  await adminLogin(page, 'partner-boss@betpro.test');
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Partner requests/ }).click();
  await expect(page.getByRole('heading', { name: 'Partner requests' })).toBeVisible();
  const card = page.getByTestId('partner-request').filter({ hasText: 'Investor D' });
  await expect(card).toContainText('0771555002');
  await expect(card).toContainText('Investor');
  await card.getByRole('button', { name: 'Mark contacted' }).click();
  await expect(page.getByTestId('partner-request').filter({ hasText: 'Investor D' })).toHaveCount(0);
  await page.getByRole('link', { name: /Contacted/ }).click();
  await expect(page.getByTestId('partner-request').filter({ hasText: 'Investor D' })).toBeVisible();
});

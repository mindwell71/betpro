import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const PHONE = '+263771239977';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  await withDb(async (h) => {
    await h.sql`delete from app_settings where key = 'rewards'`;
    await h.sql`delete from admin_users where email = 'rewards@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'rewards@betpro.test', passwordHash: await hashPassword('rewards-pass-1234'), role: 'admin' });
    await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Reward Player', passwordHash: await hashPassword('rewardpass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active' } });
  });
});
test.afterAll(() => withDb((h) => h.sql`delete from app_settings where key = 'rewards'`));

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('rewards@betpro.test');
  await page.getByLabel('Password').fill('rewards-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('staff switch on VIP cashback and the daily streak; players see their level and streak', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'VIP & daily rewards' }).click();
  await expect(page.getByRole('heading', { name: 'VIP & daily rewards' })).toBeVisible();
  await page.getByLabel('VIP cashback is on').check();
  await page.getByLabel('Level 1 cashback percent').fill('1');
  await page.getByLabel('Daily streak is on').check();
  await page.getByRole('button', { name: 'Save rewards' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239977');
  await page.getByLabel('Password', { exact: true }).fill('rewardpass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
  await page.goto('/rewards');
  await expect(page.getByRole('heading', { name: 'VIP & daily rewards' })).toBeVisible();
  await expect(page.getByTestId('vip-level')).toHaveText('No level yet');
  await expect(page.getByText('Stake $10.00 more this week to reach')).toBeVisible();
  await expect(page.getByRole('table')).toContainText('Bronze');
  await expect(page.getByTestId('streak-days')).toHaveText('0 days');
  await expect(page.getByRole('link', { name: 'Place a ticket' })).toBeVisible();
});

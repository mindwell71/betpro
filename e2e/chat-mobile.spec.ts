import { expect, test } from '@playwright/test';
import { users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const P = { phone: '+263771239809', local: '0771239809' };

test.skip(({ isMobile }) => !isMobile, 'Phone layout only');

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.sql`delete from users where phone = ${P.phone}`;
    await h.db.insert(users).values({ phone: P.phone, countryCode: 'ZW', fullName: 'Mobile Person', passwordHash: await hashPassword('chatpass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
  });
});

test('on a phone the header fits, chat fits the screen and the support button is reachable', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(P.local);
  await page.getByLabel('Password', { exact: true }).fill('chatpass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await expect(page.getByRole('link', { name: 'Chat' }).first()).toBeVisible();
  await page.getByRole('link', { name: 'Support' }).last().click();
  await expect(page).toHaveURL(/\/chat\/support$/);
  await expect(page.getByLabel('Message', { exact: true })).toBeInViewport();
  expect(await overflow()).toBeLessThanOrEqual(0);
});

import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const PHONE = '+263771239995';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

let playerId = 0;
test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  await clearFixtures();
  await insertSampleFixtures();
  await withDb(async (h) => {
    await h.sql`delete from users where phone in (${PHONE}, '+263771239996')`;
    await h.sql`delete from admin_users where email = 'tools@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'tools@betpro.test', passwordHash: await hashPassword('tools-pass-1234'), role: 'admin' });
    const [u] = await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Forgetful Player', passwordHash: await hashPassword('oldpass123', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .returning();
    playerId = u!.id;
  });
});

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('tools@betpro.test');
  await page.getByLabel('Password').fill('tools-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('staff add and subtract funds, fix the name and phone, and reset a forgotten password', async ({ page }) => {
  await adminLogin(page);
  await page.goto(`${ADMIN}/users/${playerId}`);
  await expect(page.getByRole('heading', { name: 'Forgetful Player' })).toBeVisible();
  await page.getByLabel('Type').selectOption('credit');
  await page.getByLabel('Amount (USD)').fill('9');
  await page.getByLabel('Note').fill('goodwill');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('$9.00').first()).toBeVisible();
  await page.getByLabel('Type').selectOption('debit');
  await page.getByLabel('Amount (USD)').fill('4');
  await page.getByLabel('Note').fill('correction');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('$5.00').first()).toBeVisible();

  await page.getByLabel('Full name').fill('Remembered Player');
  await page.getByLabel('Phone number (used to log in)').fill('+263771239996');
  await page.getByRole('button', { name: 'Save name and phone' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Remembered Player' })).toBeVisible();

  await page.getByRole('button', { name: 'Reset password' }).click();
  const msg = page.getByRole('status').filter({ hasText: 'Temporary password:' });
  await expect(msg).toBeVisible();
  const temp = /Temporary password: (\S+)/.exec((await msg.textContent())!)![1]!;

  // The player logs in with the new phone number and the temporary password.
  const player = await page.context().browser()!.newPage();
  await player.goto('/login');
  await player.getByLabel('Phone number').fill('0771239996');
  await player.getByLabel('Password', { exact: true }).fill(temp);
  await player.getByRole('button', { name: 'Log in' }).click();
  await expect(player.getByRole('link', { name: 'Balance $5.00' })).toBeVisible();
  await player.close();
});

test('log in as a player: the website opens look-only with a staff banner', async ({ page, context }) => {
  await adminLogin(page);
  await page.goto(`${ADMIN}/users/${playerId}`);
  const [site] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Log in as this player' }).click()]);
  await site.waitForLoadState();
  const banner = site.getByRole('status').filter({ hasText: 'Staff view' });
  await expect(banner).toContainText('Staff view: Remembered Player (+263771239996). Look-only');
  await expect(site.getByRole('link', { name: 'Balance $5.00' })).toBeVisible();

  // Betting as the player is refused.
  await site.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  const slip = site.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByPlaceholder('Stake').fill('1');
  await slip.getByRole('button', { name: 'Place bet $1.00' }).click();
  await expect(slip.getByRole('alert')).toContainText('Staff view is look-only');
  await expect(site.getByRole('link', { name: 'Balance $5.00' })).toBeVisible();

  await banner.getByRole('button', { name: 'Exit staff view' }).click();
  await expect(site.getByRole('link', { name: 'Log in' }).first()).toBeVisible();

  await page.goto(`${ADMIN}/audit`);
  await expect(page.locator('table')).toContainText('player.staff_view');
});

import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const API = 'http://localhost:4100/api';
const PHONE = '+263771239990';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

test.beforeAll(async ({ request }, info) => {
  if (info.project.name !== 'desktop') return;
  await clearFixtures();
  await insertSampleFixtures();
  await withDb(async (h) => {
    await h.sql`delete from admin_users where email = 'bonus@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'bonus@betpro.test', passwordHash: await hashPassword('bonus-pass-1234'), role: 'admin' });
    await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Bonus Player', passwordHash: await hashPassword('bonuspass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active' } });
  });
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'bonus@betpro.test', password: 'bonus-pass-1234' } })).json()).token;
  // Default bonus rules (other runs may have changed them); 2 selections so the sample matches can make a bonus ticket.
  await request.patch(`${API}/admin/settings/betting`, { headers: { authorization: `Bearer ${token}` }, data: { reset: ['bonusBettingEnabled', 'bonusMinSelectionOddsMilli', 'bonusMaxWinCents', 'bonusExpiryDays', 'freeSpinsEnabled', 'freeSpinValueCents', 'freeSpinMaxSpins', 'freeSpinMaxWinCents', 'freeSpinExpiryDays'] } });
  await request.patch(`${API}/admin/settings/betting`, { headers: { authorization: `Bearer ${token}` }, data: { bonusMinSelections: 2, bonusMinTotalOdds: 3 } });
});

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('bonus@betpro.test');
  await page.getByLabel('Password').fill('bonus-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('staff give a bonus and Aviator free spins', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Bonuses' }).first().click();
  await expect(page.getByRole('heading', { name: 'Bonuses' })).toBeVisible();
  await expect(page.getByText('at least 2 selections')).toBeVisible();
  await page.getByLabel('Player phone').fill('0771239990');
  await page.getByLabel('Amount $').fill('6');
  await page.getByLabel('Reason').fill('loyalty gift');
  await page.getByRole('button', { name: 'Give bonus' }).click();
  await expect(page.getByRole('status')).toContainText("Bonus given. The player's bonus account now has $6.00.");
  await expect(page.locator('table')).toContainText('Given by staff: loyalty gift');

  await page.getByRole('link', { name: 'Free spins' }).first().click();
  await expect(page.getByText('Aviator is not connected yet')).toBeVisible();
  await page.getByLabel('Player phone').fill('0771239990');
  await page.getByLabel('Number of spins').fill('20');
  await page.getByLabel('Reason').fill('weekend promo');
  await page.getByRole('button', { name: 'Give free spins' }).click();
  await expect(page.getByRole('status')).toContainText('Free spins given.');
  await expect(page.locator('table')).toContainText('20/20 × $0.10');
});

test('the player sees the bonus account and places a bonus ticket; winnings rules shown on the slip', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239990');
  await page.getByLabel('Password', { exact: true }).fill('bonuspass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $0.00' })).toBeVisible();

  await page.goto('/bonuses');
  await expect(page.getByRole('region', { name: 'Bonus account' })).toContainText('$6.00');
  await expect(page.getByRole('region', { name: 'Bonuses' })).toContainText('Given by staff: loyalty gift');
  await expect(page.getByRole('region', { name: 'Bonus ticket rules' })).toContainText('At least 2 selections');
  const spins = page.getByRole('region', { name: 'Free spins' });
  await expect(spins).toContainText('20 of 20 free spins · $0.10 each');
  await expect(spins).toContainText('Aviator is coming soon');

  await page.goto('/');
  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByRole('checkbox', { name: /Pay with bonus balance/ }).check();
  await expect(slip).toContainText('A bonus ticket needs at least 2 selections');
  await page.getByRole('button', { name: 'Test Rovers at 5.00' }).first().click(); // 2.30 × 5.00 = 11.50
  await slip.getByPlaceholder('Stake').fill('4');
  await expect(slip).toContainText('Bonus $6.00');
  // Stake not returned: 4 × 11.50 = 46, net winnings $42.00, all paid (max win $100)
  await expect(slip).toContainText('Potential win$42.00');
  await slip.getByRole('button', { name: 'Place bonus bet $4.00' }).click();
  await expect(slip.getByRole('status')).toContainText('Bet placed!');
  await expect(page.getByRole('link', { name: 'Balance $0.00' })).toBeVisible(); // main balance untouched
  await page.goto('/wallet');
  await expect(page.getByRole('link', { name: /Bonus account \$2\.00/ })).toBeVisible();
});

test('100% deposit bonus: wagering progress, and a withdrawal needs the player to accept the bonus is cancelled', async ({ page, request }) => {
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'bonus@betpro.test', password: 'bonus-pass-1234' } })).json()).token;
  const auth = { authorization: `Bearer ${token}` };
  await withDb((h) => h.sql`delete from users where phone = '+263771239991'`);
  await withDb(async (h) => {
    await h.db.insert(users).values({ phone: '+263771239991', countryCode: 'ZW', fullName: 'Deposit Player', passwordHash: await hashPassword('bonuspass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
  });
  const [u] = await withDb((h) => h.sql`select id from users where phone = '+263771239991'`);
  await request.patch(`${API}/admin/settings/betting`, { headers: auth, data: { reset: ['depositBonusWagering'] } });
  const promo = await (await request.post(`${API}/admin/promotions`, { headers: auth, data: { type: 'deposit', name: 'Welcome 100%', active: true, rules: { reward: 'cash', firstDepositOnly: true, percentBp: 10000, maxBonusCents: 1000 } } })).json();
  await request.post(`${API}/admin/players/${u!.id}/wallet`, { headers: auth, data: { type: 'deposit', amountUsd: 20, note: 'cash', requestId: `dep-${Date.now()}` } });
  await request.patch(`${API}/admin/promotions/${promo.id}`, { headers: auth, data: { active: false } });

  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239991');
  await page.getByLabel('Password', { exact: true }).fill('bonuspass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $20.00' })).toBeVisible();

  await page.goto('/bonuses');
  const w = page.getByRole('region', { name: 'Bonus wagering' });
  await expect(w).toContainText('Welcome 100% (deposit bonus)');
  await expect(w).toContainText('Bet $30.00 more to unlock $10.00');
  await expect(w).toContainText('Wagered $0.00 of $30.00');

  await page.goto('/deposit?tab=withdraw');
  const warn = page.getByRole('alert').filter({ hasText: 'You have an active bonus' });
  await expect(warn).toContainText('Withdrawing now cancels your $10.00 bonus');
  await page.getByLabel('Amount (USD)').fill('5');
  await expect(page.getByText('Tick the box to confirm your bonus will be cancelled')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit' })).toBeDisabled();
  await warn.getByLabel('I understand my bonus will be cancelled').check();
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Waiting for approval' })).toBeVisible();
  await page.goto('/bonuses');
  await expect(page.getByRole('region', { name: 'Bonus account' })).toContainText('$0.00');
  await expect(page.getByRole('region', { name: 'Bonus wagering' })).toHaveCount(0);
});

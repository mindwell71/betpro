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

test('staff cannot give a bonus, free bet or free spins to a chosen player: rewards come from promotions for all', async ({ page, request }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Bonuses' }).first().click();
  await expect(page.getByRole('heading', { name: 'Bonuses' })).toBeVisible();
  await expect(page.getByText('at least 2 selections')).toBeVisible();
  await expect(page.getByText('Staff cannot give a bonus to a chosen player')).toBeVisible();
  await expect(page.getByLabel('Player phone')).toHaveCount(0);
  await page.getByRole('link', { name: 'Free bets' }).first().click();
  await expect(page.getByText('Staff cannot give one to a chosen player')).toBeVisible();
  await expect(page.getByLabel('Player phone')).toHaveCount(0);
  await page.getByRole('link', { name: 'Free spins' }).first().click();
  await expect(page.getByText('Aviator is not connected yet')).toBeVisible();
  await expect(page.getByText('never to one chosen player')).toBeVisible();
  await expect(page.getByLabel('Player phone')).toHaveCount(0);

  // A promotion for everyone: an offer any player can claim, $6 to the bonus account.
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'bonus@betpro.test', password: 'bonus-pass-1234' } })).json()).token;
  const now = Date.now();
  const r = await request.post(`${API}/admin/promotions`, {
    headers: { authorization: `Bearer ${token}` },
    data: { type: 'offer', name: 'Loyalty reward', active: true, startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + 86_400_000).toISOString(), rules: { reward: 'cash', amountCents: 600, target: 'none', targetValue: 0, useBy: new Date(now + 2 * 86_400_000).toISOString() } },
  });
  expect(r.ok()).toBe(true);
  // Free spins as a future promotion would add them.
  await withDb(async (h) => {
    const [u] = await h.sql`select id from users where phone = ${PHONE}`;
    await h.sql`delete from free_spins where user_id = ${u!.id}`;
    await h.sql`insert into free_spins (user_id, spins, spin_value_cents, max_win_cents, expires_at, source, request_id) values (${u!.id}, 20, 10, 5000, now() + interval '7 days', 'Promotion: weekend spins', ${`e2e-${now}`})`;
  });
});

test('the player sees the bonus account and places a bonus ticket; winnings rules shown on the slip', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239990');
  await page.getByLabel('Password', { exact: true }).fill('bonuspass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $0.00' })).toBeVisible();

  // The player claims the offer that every customer can claim.
  await page.goto('/promotions');
  await page.getByRole('button', { name: 'Claim' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Claimed' })).toContainText('bonus account');
  await page.goto('/bonuses');
  await expect(page.getByRole('region', { name: 'Bonus account' })).toContainText('$6.00');
  await expect(page.getByRole('region', { name: 'Bonuses' })).toContainText('Loyalty reward (offer)');
  await expect(page.getByRole('region', { name: 'Bonus ticket rules' })).toContainText('At least 2 selections');
  const spins = page.getByRole('region', { name: 'Free spins' });
  await expect(spins).toContainText('20 of 20 free spins · $0.10 each');
  await expect(spins).toContainText('Aviator is coming soon');

  await page.goto('/');
  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  // Paying with bonus is a choice; chosen, the slip stakes the whole $6.00 bonus at once.
  await expect(slip.getByTestId('bonus-choice')).toContainText('Pay with bonus balance$6.00');
  await slip.getByLabel('Pay with bonus balance').check();
  await expect(slip.getByTestId('bonus-choice')).toContainText('your whole bonus goes on this ticket');
  await expect(slip.getByPlaceholder('Stake')).toHaveValue('6.00');
  await expect(slip.getByPlaceholder('Stake')).toHaveAttribute('readonly', '');
  await expect(slip).toContainText('A bonus ticket needs at least 2 selections');
  await page.getByRole('button', { name: 'Test Rovers at 5.00' }).first().click(); // 2.30 × 5.00 = 11.50
  await expect(slip).toContainText('Bonus $6.00');
  // Stake not returned: 6 × 11.50 = 69, net winnings $63.00, all paid (max win $100)
  await expect(slip).toContainText('Potential win$63.00');
  await slip.getByRole('button', { name: 'Place bonus bet $6.00' }).click();
  await expect(slip.getByRole('status')).toContainText('Bet placed!');
  await expect(page.getByRole('link', { name: 'Balance $0.00' })).toBeVisible(); // main balance untouched
  await page.goto('/wallet');
  await expect(page.getByRole('link', { name: /Bonus account \$0\.00/ })).toBeVisible();
  await withDb((h) => h.sql`update promotions set active = false where name = 'Loyalty reward'`);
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

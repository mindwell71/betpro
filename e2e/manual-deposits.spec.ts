import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const PHONE = '+263771234588';
const LOCAL = '0771234588';
const REF = 'MP261214.1530.E2E777';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  await withDb(async (h) => {
    await h.sql`delete from app_settings where key = 'manualDeposits'`;
    await h.sql`delete from manual_deposit_allocations`;
    await h.sql`delete from manual_deposits`;
    await h.sql`delete from users where phone = ${PHONE}`;
    await h.sql`delete from admin_users where email = 'ecocash@betpro.test'`;
    await h.db.insert(users).values({ phone: PHONE, countryCode: 'ZW', fullName: 'Rudo Payer', passwordHash: await hashPassword('rudopass1', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
    await h.db.insert(adminUsers).values({ email: 'ecocash@betpro.test', passwordHash: await hashPassword('ecocash-pass-123'), role: 'admin' });
  });
});
test.afterAll(() => withDb((h) => h.sql`delete from app_settings where key = 'manualDeposits'`));

async function balanceCents(): Promise<number> {
  return withDb(async (h) => {
    const [r] = await h.sql<{ b: string }[]>`select coalesce(a.balance_cents, 0) as b from wallet_accounts a join users u on u.id = a.user_id where u.phone = ${PHONE} and a.kind = 'player'`;
    return Number(r?.b ?? 0);
  });
}

async function loginAdmin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('ecocash@betpro.test');
  await page.getByLabel('Password').fill('ecocash-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('a player pastes an EcoCash SMS, is credited at once (locked), and staff reject it so it is taken back', async ({ page, browser }) => {
  await loginAdmin(page);
  await page.goto(`${ADMIN}/ecocash-deposits`);
  const form = page.getByRole('form', { name: 'EcoCash deposit settings' });
  await form.getByLabel('Players can deposit by sending EcoCash and pasting the SMS').check();
  const numbers = form.getByRole('group', { name: 'EcoCash numbers' });
  for (const [n, name] of [['0771999888', 'BetProStar Payments'], ['0782223333', 'BetProStar Two']]) {
    await numbers.getByLabel('New EcoCash number').fill(n!);
    await numbers.getByLabel('Registered name on it').fill(name!);
    await numbers.getByRole('button', { name: 'Add number' }).click();
  }
  // The first number added is in use; pick the second, then back to the first.
  await expect(numbers.getByTestId('number-0771999888')).toContainText('In use');
  await numbers.getByLabel('Use 0782223333').check();
  await expect(numbers.getByTestId('number-0782223333')).toContainText('In use');
  await numbers.getByLabel('Use 0771999888').check();
  await form.getByRole('button', { name: 'Save settings' }).click();
  await expect(form.getByText('Saved.')).toBeVisible();

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  await player.goto('/login');
  await player.getByLabel('Phone number').fill(LOCAL);
  await player.getByLabel('Password', { exact: true }).fill('rudopass1');
  await player.getByRole('button', { name: 'Log in' }).click();
  await expect(player.getByRole('link', { name: 'My account' }).first()).toBeVisible();
  await player.goto('/deposit');
  const box = player.getByRole('region', { name: 'Send by EcoCash' });
  await expect(box.getByTestId('manual-number')).toHaveText('0771999888');
  await box.getByLabel('Amount sent (USD)').fill('10');
  await box.getByLabel('Your EcoCash number').fill('0771234588');
  await box.getByLabel('Transaction reference').fill(REF);
  await box.getByLabel('EcoCash confirmation SMS').fill(`Transfer Confirmation. ${REF}. You have sent USD 10.00 to 0771999888 BETPROSTAR PAYMENTS. New balance USD 3.20`);
  await box.getByRole('button', { name: 'Submit deposit' }).click();
  await expect(box.getByRole('status')).toContainText('$10.00 added to your balance');
  await expect(box.getByTestId('manual-history')).toContainText('Being checked');
  expect(await balanceCents()).toBe(1000);

  // The same SMS cannot be used twice.
  await box.getByLabel('Amount sent (USD)').fill('10');
  await box.getByLabel('Your EcoCash number').fill('0771234588');
  await box.getByLabel('Transaction reference').fill(REF);
  await box.getByLabel('EcoCash confirmation SMS').fill(`Transfer Confirmation. ${REF}. You have sent USD 10.00 to 0771999888 BETPROSTAR PAYMENTS. New balance USD 3.20`);
  await box.getByRole('button', { name: 'Submit deposit' }).click();
  await expect(box.getByRole('alert')).toBeVisible();
  expect(await balanceCents()).toBe(1000);

  await page.reload();
  const row = page.getByTestId(`manual-${REF}`);
  await expect(row).toContainText('$10.00');
  await expect(row).toContainText('✓ The SMS contains the reference');
  await row.getByRole('button', { name: 'Reject' }).click();
  await row.getByLabel(/Reason for rejecting deposit/).fill('Not on our EcoCash statement');
  await expect(row).toContainText('Takes back $10.00');
  await row.getByRole('button', { name: 'Reject & take back' }).click();
  // Decided deposits leave the "Waiting" list.
  await expect(row).toHaveCount(0);
  await expect.poll(balanceCents).toBe(0);
  await page.goto(`${ADMIN}/ecocash-deposits?status=rejected`);
  await expect(page.getByTestId(`manual-${REF}`)).toContainText('Rejected');

  await player.reload();
  await expect(player.getByTestId('manual-history')).toContainText('Not confirmed');
  await ctx.close();
});

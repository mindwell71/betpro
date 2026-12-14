import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const API = 'http://localhost:4100/api';
const PHONE = '+263771239980';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

test.beforeAll(async ({ request }, info) => {
  if (info.project.name !== 'desktop') return;
  let id = 0;
  await withDb(async (h) => {
    await h.sql`delete from withdrawals`;
    await h.sql`delete from free_bets where user_id in (select id from users where phone = ${PHONE})`;
    await h.sql`delete from admin_users where email = 'pay@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'pay@betpro.test', passwordHash: await hashPassword('pay-pass-12345'), role: 'owner' });
    const [u] = await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Tendai Moyo', passwordHash: await hashPassword('paypass123', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active' } })
      .returning();
    id = u!.id;
  });
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'pay@betpro.test', password: 'pay-pass-12345' } })).json()).token;
  // Deposits and withdrawals switched on (other test runs may have switched them off).
  await request.patch(`${API}/admin/settings/betting`, { headers: { authorization: `Bearer ${token}` }, data: { reset: ['withdrawalsEnabled', 'minWithdrawalCents', 'maxWithdrawalCents', 'withdrawalTurnoverBp', 'withdrawalFeeBp', 'withdrawalForfeitsFreeBets'] } });
  await request.post(`${API}/admin/players/${id}/wallet`, { headers: { authorization: `Bearer ${token}` }, data: { type: 'deposit', amountUsd: 20, note: 'cash', requestId: `pay-${Date.now()}` } });
});

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('pay@betpro.test');
  await page.getByLabel('Password').fill('pay-pass-12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}
async function playerLogin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239980');
  await page.getByLabel('Password', { exact: true }).fill('paypass123');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $20.00' })).toBeVisible();
}

test('deposit sheet: cash and EcoCash (send and paste the SMS); other methods are coming soon', async ({ page }) => {
  await withDb((h) => h.sql`delete from app_settings where key = 'manualDeposits'`);
  await playerLogin(page);
  await page.getByRole('link', { name: 'Deposit' }).first().click();
  await expect(page).toHaveURL(/\/deposit/);
  const methods = page.getByRole('radiogroup', { name: 'Payment method' });
  await expect(methods.getByRole('radio')).toHaveCount(2);
  for (const name of ['Cash deposit, Via agent', 'EcoCash, Send & paste SMS']) await expect(methods.getByRole('radio', { name })).toHaveCount(1);
  for (const name of ['OneMoney', 'InnBucks', 'Visa / Mastercard', "O'mari", 'USDT (crypto)']) await expect(methods.getByText(`${name}: coming soon`)).toBeAttached();
  await expect(methods.getByRole('radio', { name: /EcoCash/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('EcoCash deposits are not available right now')).toBeVisible();
  await expect(page.getByText(/Paynow/)).toHaveCount(0);

  // Cash: how to pay an agent.
  await methods.getByRole('radio', { name: /Cash deposit/ }).click();
  await expect(page.getByRole('region', { name: 'Cash deposit' })).toContainText('+263771239980');
  await expect(page.getByRole('link', { name: 'Message support' })).toBeVisible();
});

test('withdraw: full name, EcoCash number and amount; waits for approval; staff approve or reject', async ({ page, browser }) => {
  await playerLogin(page);
  await page.goto('/deposit');
  await page.getByRole('tab', { name: 'Withdraw' }).click();
  await expect(page.getByRole('heading', { name: 'Withdraw funds' })).toBeVisible();
  await expect(page.getByLabel('Full name')).toHaveValue('Tendai Moyo');
  await expect(page.getByLabel('EcoCash number')).toHaveValue('077 123 9980');
  await page.getByLabel('Amount (USD)').fill('25');
  await expect(page.getByText('This is more than your balance')).toBeVisible();
  // The player received free bets (already used) and has bet nothing: a 25% fee, which they must accept.
  await withDb((h) => h.sql`insert into free_bets (user_id, amount_cents, status, expires_at, source) select id, 100, 'used', now() + interval '1 day', 'Promotion: deposit free bets' from users where phone = ${PHONE}`);
  await page.goto('/deposit?tab=withdraw');
  await page.getByLabel('Amount (USD)').fill('7.50');
  const terms = page.getByTestId('withdraw-terms');
  await expect(terms).toContainText('You received free bets and have bet $0.00 of the $10.00 needed (50% of your deposits)');
  await expect(terms).toContainText('25% fee of $1.88: you receive $5.62');
  await expect(page.getByText('Tick the box to accept the withdrawal conditions')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit' })).toBeDisabled();
  await terms.getByLabel('I understand and want to withdraw').check();
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Waiting for approval' })).toContainText('Withdrawals take 2 to 5 minutes once approved.');
  await expect(page.getByRole('status')).toContainText('Withdrawal fee: $1.88');
  await expect(page.getByRole('link', { name: 'Balance $12.50' })).toBeVisible(); // held until staff decide
  await expect(page.getByRole('region', { name: 'My withdrawals' })).toContainText('Waiting for approval');

  const admin = await browser.newPage();
  await adminLogin(admin);
  await admin.goto(`${ADMIN}/payments`);
  await expect(admin.getByText('1 waiting for approval, $5.62 in total')).toBeVisible();
  const row = admin.getByRole('row', { name: /Tendai Moyo/ });
  await expect(row).toContainText('0771239980');
  await expect(row).toContainText('fee $1.88 kept');
  await row.getByRole('button', { name: 'Approve' }).click();
  await row.getByLabel(/EcoCash reference/).fill('MP241202.1530.A12345');
  await row.getByRole('button', { name: 'I have sent it' }).click();
  await expect(admin.getByText('0 waiting for approval')).toBeVisible();

  await page.goto('/deposit?tab=withdraw');
  await expect(page.getByRole('region', { name: 'My withdrawals' })).toContainText('Sent to EcoCash');

  // A second request (nothing deposited since the last withdrawal: no fee), rejected: the money comes back.
  await page.getByLabel('Amount (USD)').fill('5');
  await expect(page.getByTestId('withdraw-terms')).toHaveCount(0);
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('link', { name: 'Balance $7.50' })).toBeVisible();
  await admin.goto(`${ADMIN}/payments`);
  const row2 = admin.getByRole('row', { name: /Tendai Moyo/ });
  await row2.getByRole('button', { name: 'Reject' }).click();
  await row2.getByLabel(/Reason for rejecting/).fill('Name does not match EcoCash');
  await row2.getByRole('button', { name: 'Reject & return money' }).click();
  await expect(admin.getByText('0 waiting for approval')).toBeVisible();
  await page.goto('/deposit?tab=withdraw');
  await expect(page.getByRole('link', { name: 'Balance $12.50' })).toBeVisible();
  const mine = page.getByRole('region', { name: 'My withdrawals' });
  await expect(mine).toContainText('Not approved');
  await expect(mine).toContainText('Name does not match EcoCash');

});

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

test('SMS deposits are gone for players; staff can still reject one left from before', async ({ page }) => {
  // The player's deposit page no longer offers SMS deposits.
  const ctx = await page.context().browser()!.newContext();
  const player = await ctx.newPage();
  await player.goto('/login');
  await player.getByLabel('Phone number').fill(LOCAL);
  await player.getByLabel('Password', { exact: true }).fill('rudopass1');
  await player.getByRole('button', { name: 'Log in' }).click();
  await expect(player.getByRole('link', { name: /^Balance/ }).first()).toBeVisible();
  await player.goto('/deposit');
  await expect(player.getByRole('radiogroup', { name: 'Payment method' })).toBeVisible();
  await expect(player.getByText(/confirmation SMS|paste/i)).toHaveCount(0);
  await ctx.close();

  // Nothing waiting: the menu has no "Old EcoCash deposits" link.
  await loginAdmin(page);
  await expect(page.getByRole('link', { name: 'Old EcoCash deposits' })).toHaveCount(0);

  // One made before the change, still waiting (not credited yet).
  await withDb(async (h) => {
    const [u] = await h.sql`select id from users where phone = ${PHONE}`;
    await h.sql`insert into manual_deposits (user_id, amount_cents, sender_phone, reference, sms_text, sms_hash, receiving_number, client_request_id)
      values (${u!.id}, 1000, '+263771234588', ${REF}, ${`Transfer Confirmation. ${REF}. You have sent USD 10.00 to 0771999888.`}, ${'e2e-' + REF}, '0771999888', ${'e2e-' + Date.now()})`;
  });
  await page.reload();
  await page.getByRole('link', { name: /Old EcoCash deposits/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Old EcoCash deposits' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0);
  const row = page.getByTestId(`manual-${REF}`);
  await expect(row).toContainText('$10.00');
  await row.getByRole('button', { name: 'Reject' }).click();
  await row.getByLabel(/Reason for rejecting deposit/).fill('Not on our EcoCash statement');
  await row.getByRole('button', { name: /^Reject/ }).last().click();
  await expect(row).toHaveCount(0);
  expect(await balanceCents()).toBe(0);
  await page.goto(`${ADMIN}/ecocash-deposits?status=rejected`);
  await expect(page.getByTestId(`manual-${REF}`)).toContainText('Rejected');
});

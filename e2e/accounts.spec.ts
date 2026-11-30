import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { adminUsers } from '@betpro/db';
import { hashPassword } from '../apps/api/src/common/password';
import { E2E_AUTH_SECRET } from '../playwright.config';
import { insertSampleFixtures, clearFixtures, withDb } from './db';

/**
 * SMS isn't really sent in tests, so after the app creates a code we replace its stored
 * HMAC with one for a code we know. Everything else is the real flow.
 */
const KNOWN = '246810';
async function setKnownCode(phone: string, purpose: 'verify_phone' | 'reset_password') {
  const hash = createHmac('sha256', E2E_AUTH_SECRET).update(`${purpose}:${phone}:${KNOWN}`).digest('hex');
  await withDb((h) => h.sql`update phone_codes set code_hash = ${hash} where phone = ${phone} and purpose = ${purpose} and consumed_at is null`);
}

test.describe.configure({ mode: 'serial' });

// A different number per project so mobile and desktop runs don't collide.
let local = '';
let e164 = '';
const PASSWORD = 'betpro2026';

test.beforeAll(async ({}, info) => {
  const n = info.project.name === 'mobile' ? '712345678' : '722345678';
  local = `0${n}`;
  e164 = `+254${n}`;
  await withDb((h) => h.sql`delete from users where phone = ${e164}`);
  await withDb((h) => h.sql`delete from phone_codes where phone = ${e164}`);
  await clearFixtures();
  await insertSampleFixtures();
});

async function fillPhone(page: Page, phone: string) {
  await page.getByLabel('Country').selectOption('KE');
  await page.getByLabel('Phone number').fill(phone);
}

test('Zimbabwe is the first and pre-selected country; every country is available', async ({ page }) => {
  await page.goto('/register');
  const select = page.getByLabel('Country');
  await expect(select).toHaveValue('ZW');
  await expect(select.locator('option').first()).toHaveText(/Zimbabwe \(\+263\)/);
  expect(await select.locator('option').count()).toBeGreaterThan(200);
});

test('register with name, phone + password, then verify the SMS code', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Tendai Moyo');
  await fillPhone(page, local);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Register' }).click();

  await expect(page).toHaveURL(/\/verify$/);
  await expect(page.getByText(`+254 ••• ••• ${e164.slice(-3)}`)).toBeVisible();
  await expect(page.getByRole('button', { name: /Resend code in \d+s/ })).toBeDisabled();

  await page.getByLabel('6-digit code').fill('000000');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'not correct' })).toBeVisible();

  await setKnownCode(e164, 'verify_phone');
  await page.getByLabel('6-digit code').fill(KNOWN);
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page).toHaveURL(/\/account\?welcome=1/);
  await expect(page.getByText('Your phone is verified')).toBeVisible();
  await expect(page.getByText(e164)).toBeVisible();
  await expect(page.getByText('Tendai Moyo')).toBeVisible();
  await expect(page.getByLabel('Full name')).toHaveCount(0); // not editable after registration
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();

  const cookie = (await page.context().cookies()).find((c) => c.name === 'bp_session');
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' });
});

test('the same number cannot register twice', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Tendai Moyo');
  await fillPhone(page, local);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'already registered' })).toBeVisible();
});

test('log in with phone + password, see the signed-in bet slip, and log out', async ({ page, isMobile }) => {
  await page.goto('/login');
  await fillPhone(page, local);
  await page.getByLabel('Password', { exact: true }).fill('wrongpass1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Wrong phone number or password' })).toBeVisible();

  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Log in' })).toHaveCount(0);

  // Signed-in header: deposit, balance, notifications and account.
  await expect(page.getByRole('link', { name: 'Deposit' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Balance $0.00' })).toHaveText('$0.00');
  await expect(page.getByRole('link', { name: 'Notifications' })).toBeVisible();

  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  if (isMobile) await page.getByRole('button', { name: /Open bet slip/ }).click();
  const slip = isMobile ? page.getByRole('dialog', { name: 'Bet slip' }) : page.locator('aside', { hasText: 'Bet slip' }).last();
  await expect(slip.getByRole('button', { name: 'Place bet' })).toBeDisabled(); // no stake yet
  await page.goto('/deposit');
  await expect(page.getByRole('heading', { name: 'Deposits are coming soon' })).toBeVisible();

  await page.goto('/account');
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible();
  await page.goto('/account');
  await expect(page).toHaveURL(/\/login\?next=\/account/);
});

test('forgot password: SMS reset code, new password, signed in', async ({ page }) => {
  await withDb((h) => h.sql`update phone_codes set created_at = created_at - interval '2 minutes' where phone = ${e164}`);
  await page.goto('/forgot-password');
  await fillPhone(page, local);
  await page.getByRole('button', { name: 'Send reset code' }).click();
  await expect(page).toHaveURL(/\/reset-password$/);
  await setKnownCode(e164, 'reset_password');
  await page.getByLabel('6-digit code').fill(KNOWN);
  await page.getByLabel('New password', { exact: true }).fill('newpass2026');
  await page.getByLabel('Repeat new password').fill('newpass2026');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page).toHaveURL(/\/account\?reset=1/);
  await expect(page.getByText('Your password was changed')).toBeVisible();
});

test('admin can find and suspend a player, who then cannot log in', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Back-office flows are covered on desktop');
  const ADMIN = 'http://localhost:3101';
  await withDb(async (h) => {
    await h.sql`delete from admin_users where email = 'players@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'players@betpro.test', passwordHash: await hashPassword('players-pass-123'), role: 'admin' });
  });
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('players@betpro.test');
  await page.getByLabel('Password').fill('players-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goto(`${ADMIN}/users?search=${e164.slice(-6)}`);
  const row = page.getByRole('row', { name: new RegExp(e164.replace('+', '\\+')) });
  await expect(row.getByText('Active')).toBeVisible();
  await row.getByRole('button', { name: 'Suspend' }).click();
  await expect(row.getByText('Suspended')).toBeVisible();

  await page.goto('/login');
  await fillPhone(page, local);
  await page.getByLabel('Password', { exact: true }).fill('newpass2026');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'suspended' })).toBeVisible();
});

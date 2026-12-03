import { expect, test, type Page } from '@playwright/test';
import { adminUsers } from '@betpro/db';
import { hashPassword } from '../apps/api/src/common/password';
import { insertSampleFixtures, clearFixtures, withDb } from './db';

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

test('register with name, phone + password: signed in straight away, no SMS code', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Tendai Moyo');
  await fillPhone(page, local);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Register' }).click();

  await expect(page).toHaveURL(/\/account\?welcome=1/);
  await expect(page.getByText('Your account is ready')).toBeVisible();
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
  await expect(page.getByRole('heading', { name: 'Deposit funds' })).toBeVisible();

  await page.goto('/account');
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible();
  await page.goto('/account');
  await expect(page).toHaveURL(/\/login\?next=\/account/);
});

test('forgot password: the page explains that support resets it', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByText('Contact BetProStar support or your agent.')).toBeVisible();
  await expect(page.getByLabel('6-digit code')).toHaveCount(0);
});

test('admin can find and suspend a player, who then cannot log in', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Back-office flows are covered on desktop');
  const ADMIN = 'http://localhost:3101/admin';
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
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'suspended' })).toBeVisible();
});

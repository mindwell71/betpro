import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const API = 'http://localhost:4100/api';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Admin covered on desktop');

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.sql`truncate app_secrets`;
    await h.sql`delete from admin_users where email in ('owner@betpro.test', 'staff2@betpro.test')`;
    await h.sql`delete from users where phone = '+263771239901'`;
    await h.db.insert(adminUsers).values([
      { email: 'owner@betpro.test', passwordHash: await hashPassword('owner-pass-1234'), role: 'owner' },
      { email: 'staff2@betpro.test', passwordHash: await hashPassword('staff-pass-1234'), role: 'admin' },
    ]);
    await h.db.insert(users).values({ phone: '+263771239901', countryCode: 'ZW', fullName: 'Key Tester', passwordHash: await hashPassword('keypass123', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
  });
});
// Remove the test keys; reading the page makes the API reload them at once.
test.afterAll(async ({ request }) => {
  await withDb((h) => h.sql`truncate app_secrets`);
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'owner@betpro.test', password: 'owner-pass-1234' } })).json()).token;
  await request.get(`${API}/admin/integrations`, { headers: { authorization: `Bearer ${token}` } });
});

async function adminLogin(page: Page, email: string, password: string) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('the owner enters keys in the admin panel; saved keys are never shown again', async ({ page }) => {
  await adminLogin(page, 'owner@betpro.test', 'owner-pass-1234');
  await page.getByRole('link', { name: 'Keys & integrations' }).click();
  const sports = page.getByRole('region', { name: 'Sports data: API-Football' });
  await expect(sports).toContainText('Not set up');
  await sports.getByLabel('API-Football key').fill('abcdef0123456789abcdef0123456789');
  await sports.getByRole('button', { name: 'Save' }).click();
  await expect(sports.getByRole('status')).toContainText('Saved');
  await expect(sports).toContainText('Working');
  await page.reload();
  const field = page.getByRole('region', { name: 'Sports data: API-Football' }).getByLabel('API-Football key');
  await expect(field).toHaveValue('');
  await expect(field).toHaveAttribute('placeholder', /Saved \(…6789\)/);
  expect(await page.content()).not.toContain('abcdef0123456789abcdef0123456789');

  // Wrong format is refused with a clear message.
  await page.getByRole('region', { name: 'Sports data: API-Football' }).getByLabel('API-Football key').fill('short');
  await page.getByRole('region', { name: 'Sports data: API-Football' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Sports data: API-Football' }).getByRole('alert')).toContainText('20 to 64');

  // No SMS anywhere.
  await expect(page.getByRole('region', { name: /SMS/ })).toHaveCount(0);
  await expect(page.getByText(/SMS/)).toHaveCount(0);
});

test('the owner turns on the Gemini AI support assistant; players are told an AI answers first', async ({ page, browser }) => {
  await adminLogin(page, 'owner@betpro.test', 'owner-pass-1234');
  await page.getByRole('link', { name: 'Keys & integrations' }).click();
  const ai = page.getByRole('region', { name: 'AI support assistant: Google Gemini' });
  await expect(ai).toContainText('Not set up');
  await expect(ai).toContainText('never their name or phone');
  await ai.getByLabel('Google Gemini API key').fill('AIzaSyE2eTestKey_abcdefghijklmnopqrstu');
  await ai.getByLabel('AI support assistant').selectOption('on');
  await ai.getByLabel('Gemini model').selectOption('gemini-2.5-flash');
  await ai.getByRole('button', { name: 'Save' }).click();
  await expect(ai.getByRole('status')).toContainText('Saved');
  await expect(ai).toContainText('Working');
  expect(await page.content()).not.toContain('AIzaSyE2eTestKey_abcdefghijklmnopqrstu');

  // Players see that the AI assistant answers first and that they can ask for a person.
  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  await player.goto('/login');
  await player.getByLabel('Phone number').fill('0771239901');
  await player.getByLabel('Password', { exact: true }).fill('keypass123');
  await player.getByRole('button', { name: 'Log in' }).click();
  await expect(player.getByRole('link', { name: 'My account' }).first()).toBeVisible();
  await player.goto('/chat/support');
  await expect(player.getByText('Our AI assistant answers straight away')).toBeVisible();
  await ctx.close();

  // Off again for the other tests.
  await ai.getByLabel('AI support assistant').selectOption('off');
  await ai.getByRole('button', { name: 'Save' }).click();
  await expect(ai).toContainText('Not set up');
});

test('generating push keys turns on notifications for players straight away', async ({ page, browser }) => {
  await adminLogin(page, 'owner@betpro.test', 'owner-pass-1234');
  await page.goto(`${ADMIN}/integrations`);
  const push = page.getByRole('region', { name: 'Push notifications' });
  await push.getByLabel('Contact for push services').fill('mailto:ops@betpro.test');
  await push.getByRole('button', { name: 'Generate keys' }).click();
  await expect(push.getByRole('status')).toContainText('Push keys created');
  await expect(push).toContainText('Working');

  const player = await (await browser.newContext()).newPage();
  await player.goto('/login');
  await player.getByLabel('Phone number').fill('0771239901');
  await player.getByLabel('Password', { exact: true }).fill('keypass123');
  await player.getByRole('button', { name: 'Log in' }).click();
  await expect(player.getByRole('link', { name: 'My account' }).first()).toBeVisible();
  await player.goto('/account');
  // Headless Chrome always reports notification permission as "denied", so the page shows the
  // "blocked" hint instead of the button; either way it no longer says notifications aren't available.
  const app = player.getByRole('region', { name: 'BetProStar app', exact: true });
  await expect(app.getByRole('button', { name: 'Turn on notifications' }).or(app.getByText('Notifications are blocked for BetProStar'))).toBeVisible();
  await expect(app).not.toContainText('available soon');
  expect((await (await player.request.get(`${API}/v1/push/config`)).json()).enabled).toBe(true);
});

test('other admins can see the status but not change keys', async ({ page }) => {
  await adminLogin(page, 'staff2@betpro.test', 'staff-pass-1234');
  await page.goto(`${ADMIN}/integrations`);
  await expect(page.getByText('Only the owner can change keys')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Sports data: API-Football' }).getByLabel('API-Football key')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
});

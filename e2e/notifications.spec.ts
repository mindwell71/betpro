import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const PHONE = '+263771239700';
const LOCAL = '0771239700';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.sql`delete from notifications where user_id is null`;
    await h.sql`delete from users where phone = ${PHONE}`;
    await h.sql`delete from admin_users where email = 'notify@betpro.test'`;
    await h.db.insert(users).values({ phone: PHONE, countryCode: 'ZW', fullName: 'Rudo Notify', passwordHash: await hashPassword('notifypass1', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
    await h.db.insert(adminUsers).values({ email: 'notify@betpro.test', passwordHash: await hashPassword('notify-pass-123'), role: 'admin' });
  });
});
test.afterAll(() => withDb((h) => h.sql`delete from notifications where user_id is null`));

async function playerLogin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(LOCAL);
  await page.getByLabel('Password', { exact: true }).fill('notifypass1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
}

test('the site can be installed as an app', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ name: 'BetProStar', short_name: 'BetProStar', display: 'standalone', start_url: '/' });
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  for (const icon of manifest.icons) expect((await request.get(icon.src)).headers()['content-type']).toBe('image/png');
  const sw = await request.get('/sw.js');
  expect(sw.status()).toBe(200);
  expect(sw.headers()['cache-control']).toContain('no-cache');
  expect(await sw.text()).toContain("addEventListener('push'");
});

test('staff send a message to all players', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Admin covered on desktop');
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('notify@betpro.test');
  await page.getByLabel('Password').fill('notify-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Notifications' }).first().click();
  await page.getByLabel('Title').fill('Weekend special');
  await page.getByLabel('Message').fill('Double cashback on all football this weekend.');
  await page.getByLabel(/Open this page/).fill('/promotions');
  await expect(page.getByLabel('Preview')).toContainText('Weekend special');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Send to all players' }).click();
  await expect(page.getByRole('status')).toContainText('Sent to all players');
  await expect(page.getByRole('row', { name: /Weekend special/ })).toContainText('/promotions');
});

test('players see the unread badge, read the message, and the badge clears', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Depends on the desktop admin test');
  await playerLogin(page);
  const envelope = page.getByRole('link', { name: 'Notifications, 1 unread' });
  await expect(envelope).toBeVisible();
  await envelope.click();
  const list = page.getByRole('list', { name: 'Notifications' });
  await expect(list).toContainText('Weekend special');
  await expect(list).toContainText('Double cashback on all football this weekend.');
  await expect(page.getByRole('region', { name: 'BetProStar app', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Notifications', exact: true })).toBeVisible(); // marked read
  await list.getByRole('link', { name: /Weekend special/ }).click();
  await expect(page).toHaveURL(/\/promotions$/);
});

test('signed-in players are invited to set up the app; the invitation can be dismissed', async ({ page }) => {
  await playerLogin(page);
  await expect(page.getByText('Get the BetProStar app and notifications')).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await page.reload();
  await expect(page.getByText('Get the BetProStar app and notifications')).toHaveCount(0);
});

test('My account has a Download app button; where the browser cannot install by itself it shows the steps', async ({ page }) => {
  await playerLogin(page);
  await page.goto('/account');
  const card = page.getByRole('region', { name: 'Download the BetProStar app' });
  await expect(card).toBeVisible();
  // The test browser offers no install prompt, so the button shows how to add the app.
  await card.getByRole('button', { name: 'Download app' }).click();
  const steps = page.getByRole('region', { name: 'How to install' });
  await expect(steps).toBeVisible();
  await expect(steps).toContainText(/Add to Home (S|s)creen/);
  await steps.getByRole('button', { name: 'Close' }).click();
  await expect(steps).toHaveCount(0);
});

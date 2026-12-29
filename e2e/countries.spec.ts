import { expect, test } from '@playwright/test';
import { adminUsers } from '@betpro/db';
import { hashPassword } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

const clean = () => withDb((h) => h.sql`delete from app_settings where key = 'geo_lock'`);

test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  await clean();
  await withDb(async (h) => {
    await h.sql`delete from admin_users where email = 'geo-boss@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'geo-boss@betpro.test', passwordHash: await hashPassword('geo-pass-12345'), role: 'owner' });
  });
});
test.afterAll(({}, info) => (info.project.name === 'desktop' ? clean() : undefined));

test('the owner turns on the geo lock with chosen countries; players from our own network keep working', async ({ page }) => {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('geo-boss@betpro.test');
  await page.getByLabel('Password').fill('geo-pass-12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Countries' }).click();
  await expect(page.getByRole('heading', { name: 'Countries' })).toBeVisible();
  await expect(page.getByTestId('geo-picked')).toContainText('Zimbabwe');

  await page.getByLabel('Search a country').fill('south af');
  await page.getByRole('checkbox', { name: 'South Africa' }).check();
  await page.getByRole('checkbox', { name: /Geo lock/ }).check();
  await page.getByRole('button', { name: 'Save countries' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  const saved = await withDb((h) => h.sql`select value from app_settings where key = 'geo_lock'`);
  expect(saved[0]!.value).toMatchObject({ enabled: true, countries: ['ZA', 'ZW'] });

  // Visitors on our own network (private addresses) are never blocked.
  await page.goto('/');
  await expect(page.getByTestId('geo-blocked-page')).toHaveCount(0);
});

test('our Aviator game: the admin page tells the owner how to set it up while it is not running', async ({ page }) => {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('geo-boss@betpro.test');
  await page.getByLabel('Password').fill('geo-pass-12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Aviator (our game)' }).click();
  await expect(page.getByRole('heading', { name: 'Aviator (our game)' })).toBeVisible();
  await expect(page.getByText('setup-aviator.sh aviator.betprostar.com')).toBeVisible();
  // The big switch hides it from the website, and shows it again.
  const sw = page.getByRole('switch', { name: 'Show the game on the website' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await sw.click();
  await expect(page.getByText('OFF: hidden from the website')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('switch', { name: 'Show the game on the website' })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('switch', { name: 'Show the game on the website' }).click();
  await expect(page.getByText('ON: shown on the website')).toBeVisible();
  await withDb((h) => h.sql`delete from app_settings where key = 'own_aviator'`);
});

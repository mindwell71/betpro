import { expect, test } from '@playwright/test';
import { adminUsers } from '@betpro/db';
import { hashPassword } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  await withDb(async (h) => {
    await h.sql`delete from app_settings where key = 'maintenance'`;
    await h.sql`delete from admin_users where email = 'upkeep@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'upkeep@betpro.test', passwordHash: await hashPassword('upkeep-pass-1234'), role: 'admin' });
  });
});
// Never leave the site closed for the other tests.
test.afterAll(() => withDb((h) => h.sql`delete from app_settings where key = 'maintenance'`));

test('staff switch on maintenance mode; players see the back-soon page until it is switched off', async ({ page, browser }) => {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('upkeep@betpro.test');
  await page.getByLabel('Password').fill('upkeep-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goto(`${ADMIN}/settings`);

  const form = page.getByRole('form', { name: 'Maintenance mode' });
  await form.getByLabel('Maintenance mode is on').check();
  await form.getByLabel('Message players see').fill('Upgrading our servers. Back in an hour.');
  await form.getByLabel('Expected back at (optional)').fill('2030-01-01T10:00');
  page.once('dialog', (d) => void d.accept());
  await form.getByRole('button', { name: 'Save maintenance mode' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Maintenance mode is ON' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'Maintenance mode is ON' })).toBeVisible();

  const player = await browser.newPage();
  await player.goto('/');
  await expect(player.getByTestId('maintenance-page')).toBeVisible();
  await expect(player.getByRole('heading', { name: 'We’ll be back soon' })).toBeVisible();
  await expect(player.getByText('Upgrading our servers. Back in an hour.')).toBeVisible();
  await expect(player.getByTestId('maintenance-ends')).toContainText('1 January');
  await player.goto('/live');
  await expect(player.getByTestId('maintenance-page')).toBeVisible();

  await form.getByLabel('Maintenance mode is on').uncheck();
  await form.getByRole('button', { name: 'Save maintenance mode' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Maintenance mode is OFF' })).toBeVisible();
  await player.goto('/');
  await expect(player.getByTestId('maintenance-page')).toHaveCount(0);
  await player.close();
});

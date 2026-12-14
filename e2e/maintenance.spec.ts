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

  // Players choose which WhatsApp opens the group: on Android each button opens that app.
  const token = (await (await page.request.post('http://localhost:4100/api/admin/auth/login', { data: { email: 'upkeep@betpro.test', password: 'upkeep-pass-1234' } })).json()).token;
  const before = (await (await page.request.get('http://localhost:4100/api/admin/settings', { headers: { authorization: `Bearer ${token}` } })).json()).whatsappGroupUrl ?? null;
  await page.request.put('http://localhost:4100/api/admin/settings/whatsapp', { headers: { authorization: `Bearer ${token}` }, data: { url: 'https://chat.whatsapp.com/AbCdEfGhIjK123' } });
  const android = await browser.newContext({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' });
  const phone = await android.newPage();
  await phone.goto('/');
  const group = phone.getByRole('region', { name: 'Join our WhatsApp group' });
  await expect(group.getByRole('link', { name: 'WhatsApp', exact: true })).toHaveAttribute('href', /^intent:\/\/chat\.whatsapp\.com\/AbCdEfGhIjK123#Intent;scheme=https;package=com\.whatsapp;/);
  await expect(group.getByRole('link', { name: 'WhatsApp Business' })).toHaveAttribute('href', /package=com\.whatsapp\.w4b;/);
  await android.close();
  await player.reload();
  await expect(player.getByRole('region', { name: 'Join our WhatsApp group' }).getByRole('link', { name: 'WhatsApp Business' })).toHaveAttribute('href', 'https://chat.whatsapp.com/AbCdEfGhIjK123');
  await page.request.put('http://localhost:4100/api/admin/settings/whatsapp', { headers: { authorization: `Bearer ${token}` }, data: { url: before } });

  await form.getByLabel('Maintenance mode is on').uncheck();
  await form.getByRole('button', { name: 'Save maintenance mode' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Maintenance mode is OFF' })).toBeVisible();
  await player.goto('/');
  await expect(player.getByTestId('maintenance-page')).toHaveCount(0);
  await player.close();
});

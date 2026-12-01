import { expect, test } from '@playwright/test';
import { users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const P = { phone: '+263771239809', local: '0771239809' };

test.skip(({ isMobile }) => !isMobile, 'Phone layout only');

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.db
      .insert(users)
      .values({ phone: P.phone, countryCode: 'ZW', fullName: 'Mobile Person', passwordHash: await hashPassword('chatpass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoNothing();
  });
});

test('on a phone the header fits, chat fits the screen and the support button is reachable', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(P.local);
  await page.getByLabel('Password', { exact: true }).fill('chatpass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  // Group chat is the round floating button (bottom-right); support is the headset in the header.
  const chat = page.getByRole('link', { name: 'Chat', exact: true });
  await expect(chat).toBeVisible();
  const box = (await chat.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.x + box.width).toBeGreaterThan(vp.width - 40);
  expect(box.y).toBeGreaterThan(vp.height / 2);
  await expect(page.locator('header').first().getByRole('link', { name: 'Support', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Support' }).last().click();
  await expect(page).toHaveURL(/\/chat\/support$/);
  await expect(page.getByLabel('Message', { exact: true })).toBeInViewport();
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test('the signed-in header fits common phone widths, even with a large balance', async ({ page, request }) => {
  await withDb(async (h) => {
    await h.sql`delete from admin_users where email = 'hdr@betpro.test'`;
    const { adminUsers } = await import('@betpro/db');
    await h.db.insert(adminUsers).values({ email: 'hdr@betpro.test', passwordHash: await hashPassword('hdr-pass-12345'), role: 'admin' });
  });
  const token = (await (await request.post('http://localhost:4100/api/admin/auth/login', { data: { email: 'hdr@betpro.test', password: 'hdr-pass-12345' } })).json()).token;
  const [u] = await withDb((h) => h.sql<{ id: number }[]>`select id from users where phone = ${P.phone}`);
  await request.post(`http://localhost:4100/api/admin/players/${u!.id}/wallet`, {
    headers: { authorization: `Bearer ${token}` },
    data: { type: 'credit', amountUsd: 12345.67, note: 'header width test', requestId: `hdr-${Date.now()}` },
  });
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(P.local);
  await page.getByLabel('Password', { exact: true }).fill('chatpass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $12,345.67' })).toBeVisible();
  for (const width of [360, 375, 412]) {
    await page.setViewportSize({ width, height: 800 });
    const header = page.locator('header').first();
    for (const name of ['BetProStar home', 'Deposit', 'Balance $12,345.67', 'Support', 'Notifications', 'My account']) {
      const el = header.getByRole('link', { name, exact: true }).first();
      const box = (await el.boundingBox())!;
      expect(box, `${name} at ${width}px`).not.toBeNull();
      expect(box.x, `${name} starts on screen at ${width}px`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} ends on screen at ${width}px`).toBeLessThanOrEqual(width);
    }
  }
});

import { expect, test } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const API = 'http://localhost:4100/api';
const PHONE = '+263771239950';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

let playerId = 0;
test.beforeAll(async ({ request }, info) => {
  if (info.project.name !== 'desktop') return; // the test itself only runs on desktop
  await clearFixtures();
  await insertSampleFixtures();
  await withDb(async (h) => {
    await h.sql`delete from admin_users where email = 'cash@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'cash@betpro.test', passwordHash: await hashPassword('cash-pass-1234'), role: 'admin' });
    const [u] = await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Cash Out', passwordHash: await hashPassword('cashpass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active' } })
      .returning();
    playerId = u!.id;
  });
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'cash@betpro.test', password: 'cash-pass-1234' } })).json()).token;
  await request.post(`${API}/admin/players/${playerId}/wallet`, { headers: { authorization: `Bearer ${token}` }, data: { type: 'deposit', amountUsd: 20, note: 'cash', requestId: `cash-${Date.now()}` } });
});

test('a player cashes out an open ticket from My bets', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239950');
  await page.getByLabel('Password', { exact: true }).fill('cashpass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $20.00' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByPlaceholder('Stake').fill('10');
  await slip.getByRole('button', { name: 'Place bet $10.00' }).click();
  await expect(slip.getByRole('status')).toContainText('Bet placed!');

  await page.goto('/my-bets');
  const ticket = page.getByRole('article', { name: /Ticket \d+/ }).first();
  // $10 at 2.30 → potential $23.00; offer = 23.00 × (1 / 2.30) × 90% = $9.00
  const button = ticket.getByRole('button', { name: 'Cash out $9.00' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(ticket).toContainText("Cash out for $9.00 now? This can't be undone.");
  await ticket.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Cashed out $9.00' })).toBeVisible();
  await expect(ticket).toContainText('Cashed out');
  await expect(page.getByRole('link', { name: 'Balance $19.00' })).toBeVisible(); // 20 − 10 + 9.00
  await page.goto('/wallet');
  await expect(page.getByText('Cash out').first()).toBeVisible();
});

test('cash out is offered right on the "Bet placed!" receipt in the bet slip', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239950');
  await page.getByLabel('Password', { exact: true }).fill('cashpass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: /^Balance/ })).toBeVisible();
  await page.goto('/');
  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByPlaceholder('Stake').fill('5');
  await slip.getByRole('button', { name: 'Place bet $5.00' }).click();
  await expect(slip.getByText('Bet placed!')).toBeVisible();
  // $5 at 2.30 → potential $11.50; offer = 11.50 × (1 / 2.30) × 90% = $4.50
  const box = slip.getByRole('group', { name: 'Cash out this ticket' });
  await box.getByRole('button', { name: 'Cash out $4.50' }).click();
  await box.getByRole('button', { name: 'Confirm' }).click();
  await expect(box.getByRole('status')).toContainText('Cashed out $4.50');
});

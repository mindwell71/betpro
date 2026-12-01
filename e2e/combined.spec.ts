import { expect, test } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const API = 'http://localhost:4100/api';
const PHONE = '+263771239960';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

test.beforeAll(async ({ request }, info) => {
  if (info.project.name !== 'desktop') return;
  await clearFixtures();
  await insertSampleFixtures();
  let id = 0;
  await withDb(async (h) => {
    await h.sql`delete from admin_users where email = 'combo@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'combo@betpro.test', passwordHash: await hashPassword('combo-pass-1234'), role: 'admin' });
    const [u] = await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Combo Player', passwordHash: await hashPassword('combopass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active' } })
      .returning();
    id = u!.id;
  });
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'combo@betpro.test', password: 'combo-pass-1234' } })).json()).token;
  await request.post(`${API}/admin/players/${id}/wallet`, { headers: { authorization: `Bearer ${token}` }, data: { type: 'deposit', amountUsd: 20, note: 'cash', requestId: `combo-${Date.now()}` } });
});

test('COMBINED: two markets of one match become ONE selection with one price', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239960');
  await page.getByLabel('Password', { exact: true }).fill('combopass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $20.00' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: /COMBINED: pick several markets on Sample United vs Demo City/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'COMBINED on Sample United vs Demo City' });
  await expect(dialog.getByText('Pick at least 2 markets.')).toBeVisible();

  // Impossible picks are refused with a clear message.
  await dialog.getByRole('region', { name: 'Match result' }).getByRole('button', { name: 'Draw' }).click();
  await dialog.getByRole('region', { name: 'Total goals 2.5' }).getByRole('button', { name: 'Over 2.5' }).click();
  await dialog.getByRole('region', { name: 'Both teams to score' }).getByRole('button', { name: 'No' }).click();
  await expect(dialog.getByRole('alert')).toContainText('can never all win together');
  await expect(dialog.getByRole('button', { name: 'Add COMBINED to bet slip' })).toBeDisabled();

  // Sample United to win + Over 2.5 goals.
  await dialog.getByRole('region', { name: 'Both teams to score' }).getByRole('button', { name: 'No, picked' }).click();
  await dialog.getByRole('region', { name: 'Match result' }).getByRole('button', { name: 'Sample United' }).click();
  await expect(dialog).toContainText('2 Selections');
  const odds = Number((await dialog.locator('b').filter({ hasText: /^\d+\.\d\d$/ }).innerText()).trim());
  expect(odds).toBeGreaterThan(1.9);
  expect(odds).toBeLessThan(2.3 * 1.9); // never better than two separate bets
  await dialog.getByRole('button', { name: 'Add COMBINED to bet slip' }).click();

  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  const combo = slip.getByRole('listitem', { name: /COMBINED, 2 Selections, Sample United vs Demo City/ });
  await expect(combo).toBeVisible();
  await expect(combo).toContainText('Sample United');
  await expect(combo).toContainText('Over 2.5');
  await expect(combo).toContainText(odds.toFixed(2));

  await slip.getByPlaceholder(/Min/).fill('5');
  await slip.getByRole('button', { name: 'Place bet $5.00' }).click();
  await expect(slip.getByRole('status')).toContainText('Bet placed!');

  await page.goto('/my-bets');
  const ticket = page.getByRole('article', { name: /Ticket \d+/ }).first();
  await expect(ticket.getByRole('listitem', { name: 'COMBINED, 2 Selections' })).toBeVisible();
  await expect(ticket).toContainText(odds.toFixed(2));
  await expect(ticket).toContainText('Cash out is not available on COMBINED bets');
});

test('one option per match: a normal pick replaces a COMBINED selection on the same match', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /COMBINED: pick several markets on Sample United vs Demo City/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'COMBINED on Sample United vs Demo City' });
  await dialog.getByRole('region', { name: 'Match result' }).getByRole('button', { name: 'Sample United' }).click();
  await dialog.getByRole('region', { name: 'Both teams to score' }).getByRole('button', { name: 'Yes' }).click();
  await expect(dialog).toContainText('2 Selections');
  await dialog.getByRole('button', { name: 'Add COMBINED to bet slip' }).click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await expect(slip.getByRole('listitem', { name: /COMBINED/ })).toBeVisible();
  await page.getByRole('button', { name: 'Demo City at 2.90' }).first().click();
  await expect(slip.getByRole('listitem', { name: /COMBINED/ })).toHaveCount(0);
  await expect(slip).toContainText('Demo City');
});

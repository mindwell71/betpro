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

test('COMBINED tables: one tap on "1&O" makes ONE selection with one price', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239960');
  await page.getByLabel('Password', { exact: true }).fill('combopass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $20.00' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'COMBINED bets on Sample United vs Demo City' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'COMBINED on Sample United vs Demo City' });
  // The groups, like a classic bookmaker: goal lines × Under/Over, then the GG/NG grids.
  for (const title of ['1X2 & Under/Over', 'Double chance & Under/Over', '1X2 & GG/NG', 'Double chance & GG/NG', 'GG & U/O 2.5'])
    await expect(dialog.getByRole('region', { name: title })).toBeVisible();
  const ou = dialog.getByRole('region', { name: '1X2 & Under/Over' });
  await expect(ou.getByRole('rowheader')).toHaveText(['1.5', '1.5', '2.5', '2.5', '3.5', '3.5', '4.5', '4.5']);
  await expect(dialog.getByRole('region', { name: 'Double chance & GG/NG' })).toContainText('1X & Y');

  // The (i) explains the short labels; the arrow folds a group away.
  await ou.getByRole('button', { name: 'What is 1X2 & Under/Over?' }).click();
  await expect(ou).toContainText('U = under the line, O = over it');
  await ou.getByRole('button', { name: 'Hide 1X2 & Under/Over' }).click();
  await expect(ou.getByRole('rowheader')).toHaveCount(0);
  await ou.getByRole('button', { name: 'Show 1X2 & Under/Over' }).click();

  const cell = ou.getByRole('button', { name: /^1&O at \d+\.\d\d: Sample United and Over 2\.5$/ });
  const odds = Number(/at (\d+\.\d\d)/.exec((await cell.getAttribute('aria-label'))!)![1]);
  expect(odds).toBeGreaterThanOrEqual(2.3);
  expect(odds).toBeLessThan(2.3 * 1.9); // never better than two separate bets
  await cell.click();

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
  await expect(ticket).toContainText('FT 1X2 - 1');
  await expect(ticket).toContainText('Under/Over - over 2.5');
  await expect(ticket).toContainText(odds.toFixed(2));
  await expect(ticket).toContainText('Cash out is not available on COMBINED bets');
});

test('the match page shows the COMBINED tables; a cell is picked, tapped again to remove, and a normal pick replaces it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: '+12 more markets' }).first().click();
  await expect(page.getByRole('heading', { name: 'Sample United' })).toBeVisible();
  const dc = page.getByRole('region', { name: 'Double chance & Under/Over' });
  const cell = dc.getByRole('button', { name: /^1X & U at \d+\.\d\d: Sample United or draw and Under 3\.5$/ });
  await cell.click();
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await expect(slip.getByRole('listitem', { name: /COMBINED, 2 Selections/ })).toContainText('Sample United or draw');
  await cell.click();
  await expect(cell).toHaveAttribute('aria-pressed', 'false');
  await expect(slip.getByRole('listitem', { name: /COMBINED/ })).toHaveCount(0);

  await page.getByRole('region', { name: '1X2 & GG/NG' }).getByRole('button', { name: /^1 & GG at/ }).click();
  await expect(slip.getByRole('listitem', { name: /COMBINED/ })).toBeVisible();
  await page.getByRole('region', { name: 'Match result' }).getByRole('button', { name: 'Demo City at 2.90' }).click();
  await expect(slip.getByRole('listitem', { name: /COMBINED/ })).toHaveCount(0);
  await expect(slip).toContainText('Demo City');
});

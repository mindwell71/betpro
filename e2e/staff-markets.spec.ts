import { expect, test } from '@playwright/test';
import { adminUsers, markets, selections, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const API = 'http://localhost:4100/api';
const ADMIN = 'http://localhost:3101/admin';
const PHONE = '+263771239970';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

let eventId = 0;

test.beforeAll(async ({ request }, info) => {
  if (info.project.name !== 'desktop') return;
  await clearFixtures();
  await insertSampleFixtures();
  let userId = 0;
  await withDb(async (h) => {
    // A market with no automatic rule (test data), as API-Football's corners would be imported.
    const [ev] = await h.sql`select e.id from events e join teams t on t.id = e.home_team_id where t.name = 'Sample United'`;
    eventId = ev!.id;
    const [m] = await h.db.insert(markets).values({ eventId, key: 'af_45', name: 'Corners Over Under' }).returning();
    await h.db.insert(selections).values([
      { marketId: m!.id, label: 'Over 9.5', name: 'Over 9.5', odds: '1.900', sortOrder: 0 },
      { marketId: m!.id, label: 'Under 9.5', name: 'Under 9.5', odds: '1.850', sortOrder: 1 },
    ]);
    await h.sql`delete from admin_users where email = 'settle@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'settle@betpro.test', passwordHash: await hashPassword('settle-pass-1234'), role: 'admin' });
    const [u] = await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Corner Player', passwordHash: await hashPassword('cornerpass1', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active' } })
      .returning();
    userId = u!.id;
  });
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'settle@betpro.test', password: 'settle-pass-1234' } })).json()).token;
  await request.post(`${API}/admin/players/${userId}/wallet`, { headers: { authorization: `Bearer ${token}` }, data: { type: 'deposit', amountUsd: 10, note: 'cash', requestId: `settle-${Date.now()}` } });
});

test('a corners bet from More markets is settled by staff in Settle markets, and paid', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239970');
  await page.getByLabel('Password', { exact: true }).fill('cornerpass1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $10.00' })).toBeVisible();

  // The match page: a tab row to swipe sideways; corners go in the Corners tab.
  await page.goto(`/match/${eventId}`);
  const tabs = page.getByRole('navigation', { name: 'Market sections' });
  await expect(tabs.getByRole('button')).toHaveText([/^All/, 'Main', 'COMBINED', 'Goals', 'Corners', 'Specials']);
  const regions = await page.locator('section[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(regions.indexOf('Corners Over Under')).toBeGreaterThan(regions.indexOf('Match result'));
  expect(regions.indexOf('Result + Goals')).toBeGreaterThan(regions.indexOf('Corners Over Under')); // COMBINED tables last
  const corners = page.getByRole('region', { name: 'Corners Over Under' });
  await expect(corners).not.toContainText('Settled by our team');
  // The ⓘ next to a market's name explains how it works.
  await corners.getByRole('button', { name: 'How Corners Over Under works' }).click();
  await expect(corners.getByRole('note')).toContainText('corner kicks');
  await corners.getByRole('button', { name: 'How Corners Over Under works' }).click();
  await expect(corners.getByRole('note')).toHaveCount(0);
  const result = page.getByRole('region', { name: 'Match result' });
  await result.getByRole('button', { name: 'How Match result works' }).click();
  await expect(result.getByRole('note')).toContainText('1 = home team wins, X = draw, 2 = away team wins');
  // COMBINED tab: only the COMBINED tables.
  await tabs.getByRole('button', { name: 'COMBINED' }).click();
  await expect(page.getByRole('region', { name: 'Result + Goals' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Match result' })).toHaveCount(0);
  // Corners tab: straight to the corners.
  await tabs.getByRole('button', { name: 'Corners' }).click();
  await expect(tabs.getByRole('button', { name: 'Corners' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('region', { name: 'Match result' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Result + Goals' })).toHaveCount(0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/market-tabs.png` });
  await corners.getByRole('button', { name: /Over 9\.5/ }).click();

  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByPlaceholder('Stake').fill('4');
  await slip.getByRole('button', { name: 'Place bet $4.00' }).click();
  await expect(slip.getByRole('status')).toContainText('Bet placed!');

  // The match ends 2-1; the score can't tell the corners, so the ticket waits for staff.
  await withDb((h) => h.sql`update events set status = 'finished', home_score = 2, away_score = 1, regulation_home_score = 2, regulation_away_score = 1, halftime_home_score = 1, halftime_away_score = 0 where id = ${eventId}`);
  await page.request.post(`${API}/admin/tickets/settle`, {
    headers: { authorization: `Bearer ${(await (await page.request.post(`${API}/admin/auth/login`, { data: { email: 'settle@betpro.test', password: 'settle-pass-1234' } })).json()).token}` },
  });
  await page.goto('/my-bets');
  await expect(page.getByRole('article', { name: /Ticket \d+/ }).first()).toContainText('Corners Over Under');

  // Staff: the menu shows 1 market waiting.
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('settle@betpro.test');
  await page.getByLabel('Password').fill('settle-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const link = page.getByRole('link', { name: /Settle markets/ }).first();
  await expect(link).toContainText('1');
  await link.click();
  await expect(page.getByRole('heading', { name: 'Settle markets' })).toBeVisible();
  const form = page.getByRole('form', { name: 'Result of Corners Over Under' });
  await expect(page.getByText('Final score 2-1')).toBeVisible();
  await expect(form).toContainText('1 bet');

  // Every option must be marked first.
  await form.getByText('Won', { exact: true }).first().click();
  await form.getByRole('button', { name: 'Save result' }).click();
  await expect(form.getByRole('alert')).toContainText('Mark every option');
  await form.getByRole('radiogroup', { name: 'Under 9.5' }).getByText('Lost', { exact: true }).click();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/settle-markets.png`, fullPage: true });
  await form.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByRole('status')).toContainText('Result saved. 1 ticket settled.');
  await page.reload();
  await expect(page.getByText('Nothing to settle')).toBeVisible();

  // The player is paid 4 × 1.90 = $7.60.
  await page.goto('/my-bets');
  await expect(page.getByRole('link', { name: 'Balance $13.60' })).toBeVisible();
});

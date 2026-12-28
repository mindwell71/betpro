import { expect, test, type Page } from '@playwright/test';
import { adminUsers, events, sql, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const API = 'http://localhost:4100/api';
const PHONE = '+263771239000';
const LOCAL = '0771239000';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Money flow covered on desktop; mobile slip covered in home tests');

let playerId = 0;

test.beforeAll(async () => {
  await clearFixtures();
  await insertSampleFixtures();
  await withDb(async (h) => {
    await h.sql`delete from users where phone = ${PHONE}`;
    await h.sql`delete from admin_users where email = 'money@betpro.test'`;
    const [u] = await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Chipo Bettor', passwordHash: await hashPassword('betpass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .returning();
    playerId = u!.id;
    await h.db.insert(adminUsers).values({ email: 'money@betpro.test', passwordHash: await hashPassword('money-pass-123'), role: 'admin' });
  });
});

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('money@betpro.test');
  await page.getByLabel('Password').fill('money-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

async function playerLogin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(LOCAL);
  await page.getByLabel('Password', { exact: true }).fill('betpass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
}

test('staff record a cash deposit for the player', async ({ page }) => {
  await adminLogin(page);
  await page.goto(`${ADMIN}/users/${playerId}`);
  await expect(page.getByRole('heading', { name: 'Chipo Bettor' })).toBeVisible();
  await page.getByLabel('Amount (USD)').fill('20');
  await page.getByLabel('Note').fill('Cash received at Harare office');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('$20.00');
});

test('the player sees the balance, places a bet, and the balance drops', async ({ page }) => {
  await playerLogin(page);
  await expect(page.getByRole('link', { name: 'Balance $20.00' })).toBeVisible();
  await page.goto('/');
  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByPlaceholder('Stake').fill('5');
  await expect(slip).toContainText('$11.50'); // 5 × 2.30 = 11.50, paid in full
  await expect(slip).toContainText('Stake × odds, paid in full');
  await expect(slip).not.toContainText(/keeps|commission/i);
  await slip.getByRole('button', { name: 'Place bet $5.00' }).click();
  await expect(slip.getByRole('status')).toContainText('Bet placed!');
  await expect(page.getByRole('link', { name: 'Balance $15.00' })).toBeVisible();

  await page.goto('/my-bets');
  const ticket = page.getByRole('article', { name: /Ticket \d+/ }).first();
  await expect(ticket).toContainText('Open');
  await expect(ticket).toContainText('Sample United');
  await expect(ticket).toContainText('$11.50');
});

test('book a bet: the slip gives a code; a shared link loads the same picks, even logged out', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Demo City at 2.90' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByRole('button', { name: 'Book bet' }).click();
  const box = slip.getByTestId('booking-code');
  await expect(box).toBeVisible();
  const code = ((await box.locator('b').textContent()) ?? '').trim();
  expect(code).toMatch(/^[A-Z2-9]{6}$/);

  const other = await browser.newPage();
  await other.goto(`/?book=${code}`);
  const otherSlip = other.locator('aside', { hasText: 'Bet slip' }).last();
  await expect(otherSlip).toContainText('Demo City', { timeout: 15_000 });
  await expect(otherSlip).toContainText('2.90');
  await expect(other).not.toHaveURL(/book=/);
  await other.close();
});

test('a bet larger than the balance is refused', async ({ page }) => {
  await playerLogin(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Demo City at 2.90' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByPlaceholder('Stake').fill('50');
  await expect(slip.getByText('Your balance is too low for this stake')).toBeVisible();
  await expect(slip.getByRole('button', { name: /Place bet/ })).toBeDisabled();
});

test('odds are bold green; a page opened before a site update reloads instead of failing silently', async ({ page }) => {
  await playerLogin(page);
  await page.goto('/');
  const btn = page.getByRole('button', { name: 'Demo City at 2.90' }).first();
  const odds = btn.locator('span').last();
  await expect(odds).toHaveCSS('color', /rgb\((21, 128, 61|22, 163, 74)\)/);
  expect(Number(await odds.evaluate((e) => getComputedStyle(e).fontWeight))).toBeGreaterThanOrEqual(700);
  await btn.click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByPlaceholder('Stake').fill('1');
  // Simulate the old page talking to new server code: the server action call fails.
  await page.route('**/*', (route) => (route.request().method() === 'POST' && route.request().headers()['next-action'] ? route.abort() : route.continue()));
  const reloaded = page.waitForEvent('load');
  await slip.getByRole('button', { name: 'Place bet $1.00' }).click();
  await expect(slip).toContainText('BetProStar was just updated. Reloading the page');
  await reloaded;
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  // The slip is still there after the reload, and nothing was charged.
  await expect(page.locator('aside', { hasText: 'Bet slip' }).last()).toContainText('Demo City');
  await expect(page.getByRole('link', { name: 'Balance $15.00' })).toBeVisible();
  await page.locator('aside', { hasText: 'Bet slip' }).last().getByRole('button', { name: 'Remove all' }).click();
});

test('when the match ends, the ticket settles and winnings land in the wallet', async ({ page, request }) => {
  // The official result arrives (normally from API-Football via the worker).
  await withDb((h) =>
    h.db
      .update(events)
      .set({ status: 'finished', homeScore: 2, awayScore: 0, halftimeHomeScore: 1, halftimeAwayScore: 0, regulationHomeScore: 2, regulationAwayScore: 0 })
      .where(sql`${events.homeTeamId} = (select id from teams where name = 'Sample United' limit 1)`),
  );
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'money@betpro.test', password: 'money-pass-123' } })).json()).token;
  const res = await request.post(`${API}/admin/tickets/settle`, { headers: { authorization: `Bearer ${token}` } });
  expect((await res.json()).tickets).toBeGreaterThanOrEqual(1);

  await playerLogin(page);
  await expect(page.getByRole('link', { name: 'Balance $26.50' })).toBeVisible(); // 15 + 11.50
  await page.goto('/my-bets?status=won');
  const won = page.getByRole('article', { name: /Ticket \d+/ }).first();
  await expect(won).toContainText('Won');
  // The ticket style: a card per selection with the corner badge, league, teams, market, pick, odds and scores.
  const card = won.getByRole('listitem').first();
  await expect(card).toContainText(/1\. \d\d\/\d\d\/\d{4} \d\d:\d\d/);
  await expect(card).toContainText('Sample United - ');
  await expect(card.locator('p.font-bold')).toHaveText('FT 1X2 - 1');
  await expect(card).toContainText('2.30');
  // The win thumb stays in the corner.
  await expect(card).toContainText('Won');
  await expect(card.locator('svg.lucide-thumbs-up')).toBeVisible();
  if (process.env.SHOT_DIR) await won.screenshot({ path: `${process.env.SHOT_DIR}/ticket-${test.info().project.name}.png` });
  await expect(card).toContainText('HT: 1-0 FT: 2-0');
  await expect(won).toContainText('Total odds');
  await expect(won).toContainText('Return$11.50');
  await expect(won).not.toContainText(/commission/i);
  await expect(won).toContainText(/Settled \d{1,2} \w{3}, \d\d:\d\d Ticket/);
  await won.getByRole('button', { name: 'Ticket & barcode' }).click();
  const dialog = page.getByRole('dialog', { name: /Ticket BPS-\d{6}/ });
  await expect(dialog.getByRole('img', { name: /Barcode BPS-\d{6}/ }).locator('rect').first()).toBeAttached();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  // The Wallet shows the balance only: players do not see a transaction history.
  await page.goto('/wallet');
  await expect(page.getByText('Balance').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Transactions' })).toHaveCount(0);
  // Only their bets show as history.
  await expect(page.getByRole('heading', { name: 'Bet history' })).toBeVisible();
  await expect(page.getByTestId('wallet-bet').first()).toContainText('Sample United');
  await expect(page.getByText(/commission/i)).toHaveCount(0);
});

test('staff see the ticket on the Bets page; there is no company commission page', async ({ page }) => {
  await adminLogin(page);
  await page.goto(`${ADMIN}/bets`);
  // The list shows one small circle per match (green ✓ won); team names are inside the ticket.
  const legs = page.getByTestId('ticket-legs').first();
  await expect(legs).toHaveAccessibleName('1 match: 1 won');
  await expect(legs).toContainText('✓');
  await expect(page.locator('table')).not.toContainText('Sample United');
  await expect(page.locator('table')).toContainText('won');
  await expect(page.locator('table')).toContainText('$11.50');
  await legs.click();
  await expect(page).toHaveURL(/\/bets\/\d+$/);
  await expect(page.locator('main')).toContainText('Sample United');
  await page.goto(`${ADMIN}/bets`);
  await expect(page.locator('table')).not.toContainText(/commission/i);
  await expect(page.getByRole('link', { name: 'Company commission' })).toHaveCount(0);
  expect((await page.goto(`${ADMIN}/commission`))?.status()).toBe(404);
});

test('staff see deposits and profit on the Analytics page', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Analytics' }).first().click();
  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
  await expect(page.getByTestId('tile-Total deposits')).toHaveText('$20.00');
  await expect(page.getByTestId('tile-Total withdrawals')).toHaveText('$0.00');
  // $5 staked, $11.50 paid back on the winning ticket → sportsbook −$6.50
  await expect(page.getByTestId('tile-Sportsbook profit')).toHaveText('-$6.50');
  await expect(page.getByTestId('tile-Casino profit')).toHaveText('$0.00');
  await expect(page.getByTestId('tile-Site profit')).toHaveText('-$6.50');
  await expect(page.getByTestId('tile-Company commission')).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Sportsbook profit by period' })).toBeVisible();
  await page.getByText('Show as table').click();
  await expect(page.locator('details table')).toContainText('$20.00');
});

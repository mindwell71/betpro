import { expect, test, type Page } from '@playwright/test';
import { adminUsers, and, eq, events, markets } from '@betpro/db';
import { hashPassword } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const OWNER = { email: 'owner@betpro.test', password: 'e2e-owner-pass-123' };
const VIEWER = { email: 'viewer@betpro.test', password: 'e2e-viewer-pass-123' };

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Back-office flows are covered on desktop');

test.beforeAll(async () => {
  await clearFixtures();
  await insertSampleFixtures();
  await withDb(async (h) => {
    await h.sql`truncate admin_audit_log, admin_sessions, admin_users restart identity cascade`;
    await h.db.insert(adminUsers).values([
      { email: OWNER.email, passwordHash: await hashPassword(OWNER.password), role: 'owner' },
      { email: VIEWER.email, passwordHash: await hashPassword(VIEWER.password), role: 'viewer' },
    ]);
  });
});

async function signIn(page: Page, who: { email: string; password: string }) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password').fill(who.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('every admin page requires signing in', async ({ page }) => {
  for (const path of ['/', '/matches', '/sports', '/audit']) {
    await page.goto(`${ADMIN}${path}`);
    await expect(page).toHaveURL(`${ADMIN}/login`);
  }
  // A forged cookie gets nowhere either.
  await page.context().addCookies([{ name: 'bp_admin', value: 'forged', url: ADMIN }]);
  await page.goto(`${ADMIN}/`);
  await expect(page).toHaveURL(/\/login\?expired=1/);
});

test('wrong password shows an error', async ({ page }) => {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Wrong email or password' })).toBeVisible();
});

test('dashboard shows live numbers and the session cookie is locked down', async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole('link', { name: 'Upcoming matches' })).toBeVisible();
  // Money, risk and what needs doing, at a glance.
  await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
  const today = page.getByRole('region', { name: 'Today' });
  await expect(today).toContainText('Money in (deposits)');
  await expect(today).toContainText('Money out (withdrawals sent)');
  await expect(today).toContainText('Profit');
  await expect(today).toContainText('Yesterday');
  await expect(page.getByRole('region', { name: 'Open bets' }).getByTestId('dash-liability')).toHaveText(/^\$[\d,]+\.\d\d$/);
  // The details (risk, data feed, activity) are in "More details", closed until opened.
  await expect(page.getByRole('heading', { name: 'Open bets (risk)' })).toBeHidden();
  await page.getByText('More details').click();
  await expect(page.getByRole('heading', { name: 'Open bets (risk)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Money held for players' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sportsbook profit, last 7 days' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Matches with the most money at risk' })).toBeVisible();
  await expect(page.getByLabel('Catalogue')).toContainText('average markets per match');
  // Day by day: how many matches each day has, and how many of them have odds.
  // "Diagnose API-Football": with no key it says so in plain words.
  const diag = page.getByRole('region', { name: 'Diagnose API-Football' });
  await diag.getByRole('button', { name: 'Run check' }).click();
  await expect(diag.getByRole('status')).toContainText('No API-Football key is set');
  const byDay = page.getByRole('table', { name: 'Odds by day' });
  await expect(byDay).toBeVisible();
  await expect(byDay.getByRole('row').nth(1)).toContainText('%');
  await expect(page.locator('a', { hasText: 'Live now' })).toContainText('1');
  await expect(page.getByText('Not connected')).toBeVisible();
  // API-Football usage: allowance, reserve, and every endpoint with how often it is fetched.
  const usage = page.getByLabel('API requests today');
  await expect(usage).toContainText('Daily allowance75,000');
  await expect(usage).toContainText('Used today0');
  await expect(usage).toContainText('Kept in reserveNone: all used'); // the whole 75,000 is used every day
  await expect(page.getByText(/Fetching 02:00–midnight Zimbabwe time/)).toBeVisible();
  const endpoints = page.getByRole('table', { name: 'Requests per endpoint' });
  await expect(endpoints.getByRole('row', { name: /Live odds/ })).toContainText('every 5 s');
  await expect(endpoints.getByRole('row', { name: /Pre-match odds, next 48 h/ })).toContainText('every 30 min');
  await expect(endpoints.getByRole('row', { name: /League standings/ })).toContainText('every 30 min');
  await expect(endpoints.getByRole('row', { name: /Upcoming fixtures/ })).toContainText('every 5 min');
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sync-panel.png`, fullPage: true });
  const cookie = (await page.context().cookies(ADMIN)).find((c) => c.name === 'bp_admin');
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict' });
});

test('featuring a match puts it in Top matches on the website', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`${ADMIN}/matches?search=Placeholder`);
  const row = page.getByRole('row', { name: /Placeholder FC vs Example Town/ });
  await row.getByRole('button', { name: 'Feature' }).click();
  await expect(row.getByRole('button', { name: 'Featured' })).toBeVisible();

  await page.goto('/');
  await expect(page.locator('article', { hasText: 'Placeholder FC' }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Top matches' })).toContainText('Placeholder FC');
});

test('suspending a market removes its odds from the website', async ({ page }) => {
  await signIn(page, OWNER);
  const [ev] = await withDb((h) => h.db.select({ id: events.id }).from(events).orderBy(events.id).limit(1));
  await page.goto(`${ADMIN}/matches/${ev!.id}`);
  await page.getByRole('button', { name: 'Suspend' }).first().click();
  await expect(page.getByText('Suspended')).toBeVisible();
  const [m] = await withDb((h) => h.db.select({ open: markets.open }).from(markets).where(and(eq(markets.eventId, ev!.id), eq(markets.isMain, true))));
  expect(m!.open).toBe(false);

  await page.getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByText('Suspended')).toHaveCount(0);
});

test('hiding a sport removes it from the website', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`${ADMIN}/sports`);
  const row = page.getByRole('row', { name: /Basketball/ });
  await row.getByRole('button', { name: 'Hide' }).click();
  await expect(row.getByText('Hidden')).toBeVisible();
  await page.goto('/sports');
  await expect(page.locator('main')).not.toContainText('Basketball');

  await page.goto(`${ADMIN}/sports`);
  await page.getByRole('row', { name: /Basketball/ }).getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('row', { name: /Basketball/ }).getByText('Visible')).toBeVisible();
});

test('the audit log records who did what', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`${ADMIN}/audit`);
  const table = page.locator('table');
  for (const action of ['event.update', 'market.suspend', 'market.open', 'sport.update', 'auth.login', 'auth.login_failed']) {
    await expect(table).toContainText(action);
  }
  await expect(table).toContainText(OWNER.email);
});

test('viewers can look but not change anything', async ({ page }) => {
  await signIn(page, VIEWER);
  await page.goto(`${ADMIN}/sports`);
  await expect(page.getByRole('button', { name: 'Hide' }).first()).toBeDisabled();
  await page.goto(`${ADMIN}/matches`);
  await expect(page.getByRole('button', { name: /Feature/ }).first()).toBeDisabled();
});

test('sign out ends the session', async ({ page }) => {
  await signIn(page, OWNER);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(`${ADMIN}/login`);
  await page.goto(`${ADMIN}/`);
  await expect(page).toHaveURL(/\/login/);
  // ...and signing in again works.
  await signIn(page, OWNER);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, OWNER);
});

test('a click in the admin menu lights up at once; a slow page shows a small spinner (no placeholders), then opens', async ({ page }) => {
  await signIn(page, OWNER);
  // Let the panel finish starting up (before that, a click is a plain link: nothing to light up).
  await page.waitForLoadState('networkidle');
  // Make the next page slow on purpose (2 s).
  await page.route('**/admin/audit**', async (route) => {
    await new Promise((r) => setTimeout(r, 2000));
    await route.continue().catch(() => undefined);
  });
  const menu = page.getByRole('navigation', { name: 'Admin' });
  await menu.getByRole('link', { name: 'Audit log' }).click();
  await expect(menu.getByRole('link', { name: 'Audit log' })).toHaveAttribute('aria-current', 'page', { timeout: 300 });
  await expect(menu.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('status', { name: 'Loading page' })).toBeVisible({ timeout: 500 });
  // The current page stays until the new one is ready.
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.locator('[data-nav-skeleton], [aria-label="Opening page"]')).toHaveCount(0);
  // Then the real page.
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible({ timeout: 6000 });
  await expect(page).toHaveURL(`${ADMIN}/audit`);
  await expect(page.getByRole('status', { name: 'Loading page' })).toBeHidden();
});

test('staff save a WhatsApp group link: a floating "WhatsApp group" button opens it on every page', async ({ page, browser }) => {
  await signIn(page, OWNER);
  await page.goto(`${ADMIN}/settings`);
  const form = page.getByRole('form', { name: 'WhatsApp group' });
  await form.getByLabel('WhatsApp group invite link').fill('https://example.com/not-whatsapp');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toContainText('chat.whatsapp.com');
  // A link copied from WhatsApp, with extra text after the code: accepted and cleaned.
  await form.getByLabel('WhatsApp group invite link').fill('https://chat.whatsapp.com/BetProStarTest123?s=cl&p=a&iam=2');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('status')).toContainText('now shows on the site');

  const site = await browser.newPage();
  for (const path of ['/', '/live', '/upcoming']) {
    await site.goto(`http://localhost:3100${path}`);
    const button = site.getByRole('button', { name: 'WhatsApp group' });
    await expect(button, path).toBeVisible();
    // Tapping asks which app to join with.
    await button.click();
    const choose = site.getByRole('dialog', { name: 'Join with which WhatsApp?' });
    await expect(choose.getByRole('link', { name: /^WhatsApp The usual/ })).toHaveAttribute('href', 'https://chat.whatsapp.com/BetProStarTest123');
    await expect(choose.getByRole('link', { name: /^WhatsApp Business/ })).toHaveAttribute('href', 'https://chat.whatsapp.com/BetProStarTest123');
    await site.keyboard.press('Escape');
    await expect(choose).toHaveCount(0);
  }

  // On Android each choice opens that exact app (falling back to the normal join page).
  const android = await browser.newContext({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36' });
  const phone = await android.newPage();
  await phone.goto('http://localhost:3100/');
  await phone.getByRole('button', { name: 'WhatsApp group' }).click();
  const sheet = phone.getByRole('dialog', { name: 'Join with which WhatsApp?' });
  const fallback = encodeURIComponent('https://chat.whatsapp.com/BetProStarTest123');
  await expect(sheet.getByRole('link', { name: /^WhatsApp The usual/ })).toHaveAttribute('href', `intent://chat.whatsapp.com/BetProStarTest123#Intent;scheme=https;package=com.whatsapp;S.browser_fallback_url=${fallback};end`);
  await expect(sheet.getByRole('link', { name: /^WhatsApp Business/ })).toHaveAttribute('href', `intent://chat.whatsapp.com/BetProStarTest123#Intent;scheme=https;package=com.whatsapp.w4b;S.browser_fallback_url=${fallback};end`);
  await android.close();

  // Removing the link removes the button.
  await form.getByLabel('WhatsApp group invite link').fill('');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('status')).toContainText('no longer shows');
  await site.goto('http://localhost:3100/');
  await expect(site.getByRole('button', { name: 'WhatsApp group' })).toHaveCount(0);
  await site.close();
});

test('staff save a Telegram group link: a "Telegram group" button opens it on every page', async ({ page, browser }) => {
  await signIn(page, OWNER);
  await page.goto(`${ADMIN}/settings`);
  const form = page.getByRole('form', { name: 'Telegram group' });
  await form.getByLabel('Telegram group link').fill('https://example.com/group');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toContainText('t.me');
  await form.getByLabel('Telegram group link').fill('t.me/BetProStarZW');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('status')).toContainText('now shows on the site');
  const site = await browser.newPage();
  await site.goto('http://localhost:3100/');
  const button = site.getByRole('link', { name: 'Telegram group' });
  await expect(button).toHaveAttribute('href', 'https://t.me/BetProStarZW');
  await expect(button).toHaveAttribute('target', '_blank');
  // Removing it hides the button.
  await form.getByLabel('Telegram group link').fill('');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('status')).toContainText('no longer shows');
  await site.reload();
  await expect(site.getByRole('link', { name: 'Telegram group' })).toHaveCount(0);
  await site.close();
});

test('the owner sees business cash and site profit on the Dashboard, and can find a ticket by number', async ({ page }) => {
  await signIn(page, OWNER);
  await page.getByText('More details').click();
  const cash = page.getByRole('region', { name: 'Business cash' });
  await expect(cash).toBeVisible();
  await expect(cash.getByText('Invested by partners')).toBeVisible();
  await expect(cash.getByTestId('cash-in')).toHaveText(/^-?\$[\d,]+\.\d\d$/);
  await expect(cash.getByTestId('cash-out')).toHaveText(/^− -?\$[\d,]+\.\d\d$/);
  await expect(cash.getByTestId('cash-now')).toHaveText(/^-?\$[\d,]+\.\d\d$/);
  await expect(cash.getByTestId('profit-net')).toHaveText(/^-?\$[\d,]+\.\d\d$/);
  // Money in the business: not set yet, the Dashboard says where to set it (Business finance).
  await withDb((h) => h.sql`delete from bank_checks`);
  await page.reload();
  await page.getByRole('region', { name: 'Money' }).getByRole('link', { name: 'Set it in Business finance' }).click();
  await expect(page).toHaveURL(/\/finance/);
  const bank = page.getByRole('region', { name: 'Money in the business' });
  const form = bank.getByRole('form', { name: 'Total money in the business' });
  await form.getByLabel('Total money in the business now ($)').fill('2,500.75');
  await form.getByLabel(/What it includes/).fill('bank + EcoCash + cash');
  await form.getByRole('button', { name: 'Start recording from this amount' }).click();
  await expect(form.getByRole('status')).toContainText('Saved: $2,500.75 in the business now');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Money in the business' }).getByTestId('bank-now')).toHaveText('$2,500.75');
  // The Dashboard shows it in its "Money" section.
  await page.goto(`${ADMIN}/`);
  await expect(page.getByRole('region', { name: 'Money' }).getByTestId('bank-now')).toHaveText('$2,500.75');
  await withDb((h) => h.sql`delete from bank_checks`);
  await page.goto(`${ADMIN}/`);

  // A player's page shows their total deposits, total withdrawn and the gateway fees on their deposits.
  const pid = await withDb(async (h) => {
    await h.sql`select purge_player(id) from users where phone = '+263771288901'`;
    const [u] = await h.sql`insert into users (phone, country_code, full_name, password_hash, status, phone_verified_at) values ('+263771288901', 'ZW', 'Money Check', 'x', 'active', now()) returning id`;
    await h.sql`insert into payments (user_id, method, amount_cents, status, reference, paid_at) values (${u!.id}, 'ecocash', 5000, 'paid', 'BPSDE2E1', now())`;
    await h.sql`insert into withdrawals (user_id, full_name, ecocash_number, amount_cents, status, client_request_id, decided_at) values (${u!.id}, 'Money Check', '+263771288901', 1200, 'paid', 'e2e1', now())`;
    return Number(u!.id);
  });
  await page.goto(`${ADMIN}/users/${pid}`);
  // Message this player: opens their support chat, ready to write.
  await page.getByRole('button', { name: '💬 Message this player' }).click();
  await expect(page).toHaveURL(/\/support\/\d+$/);
  await expect(page.getByLabel('Reply')).toBeVisible();
  await page.goto(`${ADMIN}/users/${pid}`);
  const money = page.getByRole('region', { name: 'Player money' });
  await expect(money.getByText('Total deposits')).toBeVisible();
  await expect(money.getByTestId('player-withdrawn')).toHaveText('$12.00');
  await expect(money.getByTestId('player-gateway-fees')).toHaveText('$1.00');
  await withDb((h) => h.sql`select purge_player(id) from users where phone = '+263771288901'`);
  await page.goto(`${ADMIN}/`);

  // Ticket search: a number that doesn't exist says so.
  const search = page.getByRole('search', { name: 'Find a ticket' });
  await search.getByLabel('Ticket number').fill('#987654321');
  await search.getByRole('button', { name: 'Find ticket' }).click();
  await expect(page).toHaveURL(`${ADMIN}/bets/987654321`);
  await expect(page.getByText('No ticket #987654321')).toBeVisible();
  await page.goto(`${ADMIN}/`);
  await page.getByRole('search', { name: 'Find a ticket' }).getByRole('button', { name: 'Find ticket' }).click();
  await expect(page.getByRole('search', { name: 'Find a ticket' }).getByRole('alert')).toContainText('Type the ticket number');
});

test('the dashboard starts with registered players, new today and their balances', async ({ page }) => {
  await signIn(page, OWNER);
  const players = page.getByRole('region', { name: 'Players' });
  await expect(players).toBeVisible();
  await expect(players.getByTestId('dash-registered')).toHaveText(/^\d[\d,]*$/);
  await expect(players.getByTestId('dash-new-today')).toHaveText(/^\d[\d,]*$/);
  await expect(players.getByTestId('dash-balances')).toHaveText(/^\$[\d,]+\.\d\d$/);
  await page.goto(`${ADMIN}/users`);
  await expect(page.getByRole('columnheader', { name: 'Balance' })).toBeVisible();
  await expect(page.getByTestId('player-balance').first()).toHaveText(/\$[\d,]+\.\d\d/);
  await expect(page.getByRole('option', { name: 'Deleted' })).toHaveCount(0);
});

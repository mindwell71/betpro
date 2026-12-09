import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const AGENT_PHONE = '+263771234500';
const AGENT_LOCAL = '0771234500';
const CUSTOMER_LOCAL = '0771234501';
const CUSTOMER_E164 = '+263771234501';

test.describe.configure({ mode: 'serial' });
let code = '';
test.skip(({ isMobile }) => isMobile, 'Agent journey covered on desktop; mobile layout checked in home tests');

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.sql`delete from referral_clicks`;
    await h.sql`delete from agent_payouts`;
    await h.sql`delete from agent_applications`;
    await h.sql`delete from agents`;
    await h.sql`delete from users where phone in (${AGENT_PHONE}, ${CUSTOMER_E164})`;
    await h.sql`delete from phone_codes where phone in (${AGENT_PHONE}, ${CUSTOMER_E164})`;
    await h.sql`delete from admin_users where email = 'agents@betpro.test'`;
    await h.db.insert(users).values({ phone: AGENT_PHONE, countryCode: 'ZW', fullName: 'Tendai Agent', passwordHash: await hashPassword('agentpass1', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
    await h.db.insert(adminUsers).values({ email: 'agents@betpro.test', passwordHash: await hashPassword('agents-pass-123'), role: 'admin' });
  });
});

async function loginPlayer(page: Page, local: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(local);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
}

test('a player asks to become an agent; staff approve it', async ({ page, browser }) => {
  // The player sends a request from their account.
  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  await loginPlayer(player, AGENT_LOCAL, 'agentpass1');
  await player.goto('/account');
  await player.locator('main').getByRole('link', { name: /Become an agent/ }).click();
  await expect(player.getByRole('heading', { name: 'Become a BetProStar agent' })).toBeVisible();
  await player.getByLabel('Agent name (customers see it)').fill('Tendai Agent');
  await player.getByLabel('Where will you find customers? (optional)').fill('My shop in Mbare');
  await player.getByRole('button', { name: 'Send request' }).click();
  await expect(player.getByRole('status')).toContainText('waiting for an answer');
  await player.reload();
  await expect(player.getByRole('status')).toContainText('waiting for an answer');

  // Staff see it on the Agents page (with a count in the menu) and approve.
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('agents@betpro.test');
  await page.getByLabel('Password').fill('agents-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Agents/ })).toContainText('1');
  await page.goto(`${ADMIN}/agents`);
  const req = page.getByRole('listitem', { name: 'Request from Tendai Agent' });
  await expect(req).toContainText('My shop in Mbare');
  await req.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('No requests waiting.')).toBeVisible();
  const [row] = await withDb((h) => h.sql`select code from agents`);
  code = row!.code as string;
  // Random code: nothing about the agent's name or betting.
  expect(code).toMatch(/^[A-Z2-9]{8}$/);
  expect(code).not.toMatch(/TENDAI|BET/);
  await expect(page.getByRole('row', { name: /Tendai Agent/ })).toContainText(`/r/${code}`);
  await ctx.close();
});

test('a rejected request shows the reason, and the player can ask again', async ({ page, browser }) => {
  const phone = '+263771234509';
  await withDb(async (h) => {
    await h.sql`delete from users where phone = ${phone}`;
    await h.db.insert(users).values({ phone, countryCode: 'ZW', fullName: 'Farai Ask', passwordHash: await hashPassword('askpass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
  });
  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  await loginPlayer(player, '0771234509', 'askpass12');
  await player.goto('/agent/apply');
  await player.getByRole('button', { name: 'Send request' }).click();
  await expect(player.getByRole('status')).toContainText('waiting for an answer');

  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('agents@betpro.test');
  await page.getByLabel('Password').fill('agents-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goto(`${ADMIN}/agents`);
  const req = page.getByRole('listitem', { name: 'Request from Farai Ask' });
  await req.getByRole('button', { name: 'Reject' }).click();
  await req.getByLabel('Reason').fill('Please visit our office first');
  await req.getByRole('button', { name: 'Confirm reject' }).click();
  await expect(page.getByText('No requests waiting.')).toBeVisible();

  await player.reload();
  await expect(player.locator('main')).toContainText('not approved: Please visit our office first');
  await expect(player.getByRole('button', { name: 'Send request' })).toBeVisible();
  await ctx.close();
  await withDb((h) => h.sql`delete from agent_applications where user_id in (select id from users where phone = ${phone})`);
});

test('the agent sees an empty dashboard with their link', async ({ page }) => {
  await loginPlayer(page, AGENT_LOCAL, 'agentpass1');
  await page.goto('/account');
  await page.locator('main').getByRole('link', { name: /Agent dashboard/ }).click();
  await expect(page.getByRole('heading', { name: 'Agent dashboard' })).toBeVisible();
  await expect(page.getByText(new RegExp(`/r/${code}$`))).toBeVisible();
  await expect(page.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', new RegExp(`^https://wa\\.me/\\?text=http[^ ]*%2Fr%2F${code}$`));
  await expect(page.getByTestId('stat-Clicks')).toHaveText('0');
  await expect(page.getByTestId('stat-Balance')).toHaveText('$0.00');
  await expect(page.getByText('25% of each customer’s first deposit', { exact: false })).toBeVisible();
  await expect(page.getByText('30% of the stake on every ticket', { exact: false })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('max');
  await expect(page.locator('main')).not.toContainText('$3');
  await expect(page.getByTestId('stat-Tickets played')).toHaveText('0');
  await expect(page.getByTestId('stat-Deposited')).toHaveText('$0.00');
  // The agent account: nothing yet, and commission is locked until Wednesday 12:00.
  await expect(page.getByRole('heading', { name: 'Agent account' })).toBeVisible();
  await expect(page.getByTestId('agent-locked')).toHaveText('$0.00');
  await expect(page.getByTestId('agent-available')).toHaveText('$0.00');
  await expect(page.getByRole('button', { name: /Locked 🔒 until Wednesday/ })).toBeDisabled();
});

test('released commission (from before Wednesday 12:00) moves to the wallet; newer commission stays locked', async ({ page }) => {
  await withDb(async (h) => {
    const [a] = await h.sql`select id from agents`;
    const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
    await h.sql`insert into agent_commissions (agent_id, kind, source_ref, base_amount_cents, rate_bp, cap_cents, amount_cents, created_at) values
      (${a!.id}, 'ticket_stake', 'ticket:e2e-old', 1000, 3000, 300, 250, ${old}),
      (${a!.id}, 'ticket_stake', 'ticket:e2e-new', 1000, 3000, 300, 120, now())`;
  });
  await loginPlayer(page, AGENT_LOCAL, 'agentpass1');
  await page.goto('/agent');
  await expect(page.getByTestId('agent-available')).toHaveText('$2.50');
  await expect(page.getByTestId('agent-locked')).toHaveText('$1.20');
  await page.getByRole('button', { name: 'Withdraw $2.50 to my wallet' }).click();
  await expect(page.getByRole('status').filter({ hasText: '$2.50 moved to your wallet' })).toBeVisible();
  await expect(page.getByTestId('agent-available')).toHaveText('$0.00');
  await expect(page.getByRole('button', { name: /Locked 🔒 until/ })).toBeDisabled();
  await page.goto('/wallet');
  await expect(page.locator('main')).toContainText('Agent commission');
  // Leave the numbers as the later tests expect them.
  await withDb(async (h) => {
    await h.sql`delete from agent_payouts`;
    await h.sql`delete from agent_commissions where source_ref like 'ticket:e2e-%'`;
  });
});

test('agent links use the neutral link domain, which forwards to the site', async ({ page, request }) => {
  await loginPlayer(page, AGENT_LOCAL, 'agentpass1');
  await page.goto('/agent');
  await expect(page.getByText(`http://links.example/r/${code}`)).toBeVisible();
  const res = await request.get(`/r/${code}`, { headers: { 'x-forwarded-host': 'links.example' }, maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(res.headers().location).toBe(`http://localhost:3100/r/${code}`);
  // Behind the live site's proxy the web server only knows its internal address: the link must still
  // send visitors on within the domain they came in on, never to that internal address.
  const live = await request.get(`/r/${code}`, { headers: { 'x-forwarded-host': 'betprostar.example', 'x-forwarded-proto': 'https' }, maxRedirects: 0 });
  expect(live.status()).toBe(303);
  expect(live.headers().location).toBe('https://betprostar.example/register');
  expect(live.headers()['set-cookie']).toContain(`bp_ref=${code}`);
});

test('a visitor opens the link and signs up', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`/r/${code.toLowerCase()}`);
  await expect(page).toHaveURL(/\/register$/);
  await page.getByLabel('Full name').fill('Rudo Chikwanha');
  await page.getByLabel('Phone number').fill(CUSTOMER_LOCAL);
  await page.getByLabel('Password', { exact: true }).fill('custpass1');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page).toHaveURL(/\/account\?welcome=1/);
  await ctx.close();
});

test('the agent sees the click, the sign-up and the customer, by period', async ({ page }) => {
  await loginPlayer(page, AGENT_LOCAL, 'agentpass1');
  await page.goto('/agent?period=today');
  await expect(page.getByTestId('stat-Clicks')).toHaveText('1');
  await expect(page.getByTestId('stat-Sign ups')).toHaveText('1');
  const customer = page.getByRole('link', { name: /Rudo Chikwanha/ });
  await expect(customer).toContainText('+263 ••• ••• 501');
  await expect(page.locator('main')).not.toContainText('771234501');

  await page.getByRole('link', { name: 'Yesterday' }).click();
  await expect(page).toHaveURL(/period=yesterday/);
  await expect(page.getByTestId('stat-Sign ups')).toHaveText('0');
  await expect(page.getByText('No customers joined in this period')).toBeVisible();

  for (const label of ['This month', 'This year', 'All time']) {
    await page.getByRole('link', { name: label }).click();
    await expect(page.getByTestId('stat-Sign ups')).toHaveText('1');
  }

  await page.getByRole('link', { name: 'Custom' }).click();
  await expect(page.getByText('Choose a start and end date')).toBeVisible();
  const today = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Harare' }).format(new Date()));
  await page.getByLabel('From', { exact: true }).fill(today);
  await page.getByLabel('To', { exact: true }).fill(today);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByTestId('stat-Clicks')).toHaveText('1');

  await page.getByRole('link', { name: /Rudo Chikwanha/ }).click();
  await expect(page.getByRole('heading', { name: 'Rudo Chikwanha' })).toBeVisible();
  await expect(page.getByText('No tickets yet')).toBeVisible();
});

test('agents cannot open other players, and non-agents cannot open the dashboard', async ({ page }) => {
  await loginPlayer(page, AGENT_LOCAL, 'agentpass1');
  const res = await page.goto('/agent/customers/999999');
  expect(res?.status()).toBe(404);
  await page.goto('/account');
  await page.getByRole('button', { name: 'Log out' }).click();
  await loginPlayer(page, CUSTOMER_LOCAL, 'custpass1');
  await page.goto('/agent');
  await expect(page).toHaveURL(/\/account$/);
});

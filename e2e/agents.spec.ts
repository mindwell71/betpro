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

test('a player asks to become an agent and is approved automatically at once', async ({ page, browser }) => {
  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  await loginPlayer(player, AGENT_LOCAL, 'agentpass1');
  await player.goto('/account');
  await player.locator('main').getByRole('link', { name: /Become an agent/ }).click();
  await expect(player.getByRole('heading', { name: 'Become a BetProStar agent' })).toBeVisible();
  await player.getByLabel('Agent name (customers see it)').fill('Tendai Agent');
  await player.getByLabel('Where will you find customers? (optional)').fill('My shop in Mbare');
  const t0 = Date.now();
  await player.getByRole('button', { name: 'Become an agent now' }).click();
  await expect(player.getByRole('heading', { name: 'Agent dashboard' })).toBeVisible();
  expect(Date.now() - t0).toBeLessThan(5000);
  await expect(player.getByRole('status').filter({ hasText: 'You are now a BetProStar agent' })).toBeVisible();
  const [row] = await withDb((h) => h.sql`select code from agents`);
  code = row!.code as string;
  // Random code: nothing about the agent's name or betting.
  expect(code).toMatch(/^[A-Z2-9]{8}$/);
  expect(code).not.toMatch(/TENDAI|BET/);
  await ctx.close();

  // Staff see the new agent; nothing is left waiting.
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('agents@betpro.test');
  await page.getByLabel('Password').fill('agents-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goto(`${ADMIN}/agents`);
  await expect(page.getByText('No requests waiting.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Tendai Agent/ })).toContainText(`/r/${code}`);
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
  // Commission rates are for staff only.
  await expect(page.locator('main')).not.toContainText('You earn');
  await expect(page.locator('main')).not.toContainText('%');
  await expect(page.locator('main')).not.toContainText('max');
  await expect(page.locator('main')).not.toContainText('$3');
  await expect(page.getByTestId('stat-Tickets played')).toHaveText('0');
  await expect(page.getByTestId('stat-Deposited')).toHaveText('$0.00');
  // The locked agent account: nothing yet, released automatically on Wednesday at 12:00.
  await expect(page.getByRole('heading', { name: 'Agent account' })).toBeVisible();
  await expect(page.getByTestId('agent-locked')).toHaveText('$0.00');
  await expect(page.getByTestId('agent-released')).toHaveText('$0.00');
  await expect(page.locator('main')).toContainText('Released Wednesday');
  await expect(page.getByRole('button', { name: /withdraw/i })).toHaveCount(0);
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
  // The agent's code is shown, locked: it can't be typed over or cleared.
  const agentCode = page.getByLabel('Agent code');
  await expect(agentCode).toHaveValue(code.toUpperCase());
  await expect(agentCode).toHaveAttribute('readonly', '');
  await agentCode.evaluate((el: HTMLInputElement) => (el.value = ''));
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

test('commission goes into the locked account (not the wallet) until Wednesday 12:00', async ({ page }) => {
  const agentWallet = () => withDb(async (h) => Number((await h.sql`select coalesce(sum(w.balance_cents), 0) as b from wallet_accounts w join users u on u.id = w.user_id where u.phone = ${AGENT_PHONE} and w.kind = 'player'`)[0]!.b));
  const before = await agentWallet();
  // Commission from the customer's first deposit (25% of $10), as the deposit records it.
  await withDb(async (h) => {
    const [a] = await h.sql`select id from agents`;
    const [c] = await h.sql`select id from users where phone = ${CUSTOMER_E164}`;
    await h.sql`insert into agent_commissions (agent_id, customer_id, kind, source_ref, base_amount_cents, rate_bp, cap_cents, amount_cents) values (${a!.id}, ${c!.id}, 'first_deposit', 'deposit:e2e-agent', 1000, 2500, 300, 250)`;
  });
  await loginPlayer(page, AGENT_LOCAL, 'agentpass1');
  await page.goto('/agent');
  await expect(page.getByTestId('agent-locked')).toHaveText('$2.50');
  await expect(page.getByTestId('agent-released')).toHaveText('$0.00');
  expect(await agentWallet()).toBe(before);
  await withDb((h) => h.sql`delete from agent_commissions where source_ref = 'deposit:e2e-agent'`);
});

test('staff set commission levels by sign-ups; the agent sees their level and what unlocks the next', async ({ page, browser }) => {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('agents@betpro.test');
  await page.getByLabel('Password').fill('agents-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goto(`${ADMIN}/agents`);
  const t = page.getByRole('table', { name: 'Commission levels' });
  await page.getByLabel('Use commission levels for every agent').check();
  await page.getByLabel('Count only sign-ups who have deposited').uncheck();
  await t.getByLabel('Level 2 from sign-ups').fill('1');
  await t.getByLabel('Level 2 ticket percent').fill('35');
  await t.getByLabel('Level 3 from sign-ups').fill('10');
  await page.getByRole('button', { name: 'Save levels' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Agents now earn the level their sign-ups unlock' })).toBeVisible();

  const ctx = await browser.newContext();
  const agent = await ctx.newPage();
  await loginPlayer(agent, AGENT_LOCAL, 'agentpass1');
  await agent.goto('/agent');
  const card = agent.getByRole('region', { name: 'Commission level' });
  await expect(card).toContainText('Level 2 · 1 sign-up');
  await expect(card).toContainText('9 more sign-ups unlock level 3: a higher commission.');
  await expect(card).toContainText('Level 3: 10+ sign-ups');
  await expect(agent.locator('main')).not.toContainText('35%');
  await ctx.close();

  // Off again: agents earn their own plan; the card is gone.
  await page.getByLabel('Use commission levels for every agent').uncheck();
  await page.getByRole('button', { name: 'Save levels' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Levels are off' })).toBeVisible();
});

test('staff add money to and take money off an agent account; the agent sees why', async ({ page, browser }) => {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('agents@betpro.test');
  await page.getByLabel('Password').fill('agents-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goto(`${ADMIN}/agents`);
  await expect(page.getByTestId('agent-locked-admin').first()).toHaveText('$0.00');

  await page.getByRole('button', { name: 'Add or take off money' }).first().click();
  let form = page.getByRole('form', { name: /^Agent account of/ });
  await form.getByLabel('Amount in dollars').fill('10');
  await form.getByLabel('Reason').fill('Bonus for 10 new customers');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('status')).toHaveText('Added $10.00. Locked account now $10.00.');
  await expect(page.getByTestId('agent-locked-admin').first()).toHaveText('$10.00');

  // Taking off more than the account holds is refused.
  await form.getByLabel('Take off').check();
  await form.getByLabel('Amount in dollars').fill('25');
  await form.getByLabel('Reason').fill('Correction');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toContainText('has only $10.00');
  await form.getByLabel('Amount in dollars').fill('4');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('status')).toHaveText('Took off $4.00. Locked account now $6.00.');

  const ctx = await browser.newContext();
  const agent = await ctx.newPage();
  await loginPlayer(agent, AGENT_LOCAL, 'agentpass1');
  await agent.goto('/agent');
  await expect(agent.getByTestId('agent-locked')).toHaveText('$6.00');
  const changes = agent.getByRole('list', { name: 'Changes by BetProStar' });
  await expect(changes).toContainText('Bonus for 10 new customers');
  await expect(changes).toContainText('+$10.00');
  await expect(changes).toContainText('Correction');
  await expect(changes).toContainText('−$4.00');
  await ctx.close();
  form = page.getByRole('form', { name: /^Agent account of/ });
  await withDb((h) => h.sql`delete from agent_adjustments`);
});

test('competitions: agents see the owner\'s "Target to beat" as a marked row, not as an agent', async ({ page }) => {
  await withDb(async (h) => {
    await h.sql`delete from agent_competitions where name = 'E2E target race'`;
    await h.sql`insert into agent_competitions (name, metric, starts_at, ends_at, tiers, target_to_beat, target_required)
      values ('E2E target race', 'signups', now() - interval '1 hour', now() + interval '1 day', '[{"target": 50, "rewardCents": 1000}]'::jsonb, 40, true)`;
  });
  await loginPlayer(page, AGENT_LOCAL, 'agentpass1');
  await page.goto('/agent');
  const board = page.getByRole('list', { name: 'Leaderboard: E2E target race' });
  await expect(board.getByTestId('comp-target')).toContainText('🎯 Target to beat');
  await expect(board.getByTestId('comp-target')).toContainText('40');
  // The target is the top row; the agent keeps their real position 1.
  await expect(board.locator('li').first()).toHaveAttribute('data-testid', 'comp-target');
  await expect(board.locator('li').nth(1)).toContainText('1. You');
  await expect(page.getByTestId('comp-target-note').first()).toContainText('Prizes are only paid to agents who reach it.');
  await withDb((h) => h.sql`delete from agent_competitions where name = 'E2E target race'`);
});

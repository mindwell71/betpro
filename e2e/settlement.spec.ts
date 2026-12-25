import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const API = 'http://localhost:4100/api';
const PHONE = '+263771239977';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

let ticketId = 0;
let odds = 0;
test.beforeAll(async ({ request }, info) => {
  if (info.project.name !== 'desktop') return;
  await clearFixtures();
  await insertSampleFixtures();
  let playerId = 0;
  await withDb(async (h) => {
    await h.sql`delete from admin_users where email = 'settle@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'settle@betpro.test', passwordHash: await hashPassword('settle-pass-1234'), role: 'admin' });
    const [u] = await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Settle Check', passwordHash: await hashPassword('settlepass1', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active', passwordHash: await hashPassword('settlepass1', PLAYER_SCRYPT_N), failedLogins: 0, lockedUntil: null } })
      .returning();
    playerId = u!.id;
  });
  const admin = { authorization: `Bearer ${(await (await request.post(`${API}/admin/auth/login`, { data: { email: 'settle@betpro.test', password: 'settle-pass-1234' } })).json()).token}` };
  await request.post(`${API}/admin/players/${playerId}/wallet`, { headers: admin, data: { type: 'deposit', amountUsd: 10, note: 'cash', requestId: `settle-${Date.now()}` } });
  const login = await request.post(`${API}/v1/auth/login`, { data: { phone: PHONE, password: 'settlepass1' } });
  expect(login.ok(), await login.text()).toBe(true);
  const player = { authorization: `Bearer ${(await login.json()).token}` };
  // A bet on Sample United to win, then the match finishes 2–1 and is settled.
  // Today's price (other test files may have changed it).
  const [sel] = await withDb((h) => h.sql`select s.id, s.odds from selections s join markets m on m.id = s.market_id join events e on e.id = m.event_id join teams t on t.id = e.home_team_id where t.name = 'Sample United' and m.key = '1x2' and s.label = '1' and e.status = 'scheduled' order by e.id limit 1`);
  odds = Number(sel!.odds);
  const res = await request.post(`${API}/v1/tickets`, { headers: player, data: { selections: [{ selectionId: sel!.id, odds }], stake: 4, clientRequestId: `settle-${Date.now()}` } });
  expect(res.ok(), await res.text()).toBe(true);
  ticketId = (await res.json()).id;
  await withDb((h) => h.sql`update events set status = 'finished', home_score = 2, away_score = 1, regulation_home_score = 2, regulation_away_score = 1, finished_at = now() - interval '10 minutes' where id = (select event_id from ticket_selections where ticket_id = ${ticketId})`);
  await request.post(`${API}/admin/tickets/settle`, { headers: admin });
});

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('settle@betpro.test');
  await page.getByLabel('Password').fill('settle-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('staff review a ticket’s settlement history and correct a result with a reason', async ({ page }) => {
  await adminLogin(page);
  await page.goto(`${ADMIN}/bets`);
  await page.getByRole('link', { name: `#${ticketId}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: `Ticket #${ticketId}` })).toBeVisible();
  // Summary like a bet slip: status, what was paid, stake, odds and what the house made.
  const paid = Math.floor((400 * Math.round(odds * 1000)) / 1000);
  await expect(page.getByTestId('ticket-status')).toHaveText('won');
  await expect(page.getByTestId('ticket-big')).toHaveText(`$${(paid / 100).toFixed(2)}`);
  await expect(page.getByText('Paid to player')).toBeVisible();
  await expect(page.getByTestId('ticket-house')).toHaveText(`−$${((paid - 400) / 100).toFixed(2)}`);
  await expect(page.getByTestId('ticket-tally')).toHaveText('1 won · 0 lost · 0 pending');
  const leg = page.getByTestId('ticket-leg').first();
  await expect(leg).toContainText('Leg 1 · kick-off');
  await expect(leg).toContainText('FT');
  await expect(leg.getByTestId('leg-result')).toHaveText('won');
  await leg.getByText(/^Settlement history/).click();
  await expect(page.getByText('Won · Official score')).toBeVisible();
  await expect(page.getByText('FT 2-1')).toBeVisible();

  const form = page.getByRole('form', { name: 'Correct this result' });
  await form.getByLabel('Correct result').selectOption('lost');
  await form.getByLabel('Reason (kept in the history)').fill('Official score was 1-2 (home and away swapped)');
  await form.getByRole('button', { name: 'Correct' }).click();
  await expect(form.getByRole('status')).toContainText('Corrected. The ticket is now lost.');
  await page.reload();
  await expect(page.getByTestId('ticket-status')).toHaveText('lost');
  await page.getByTestId('ticket-leg').first().getByText(/^Settlement history/).click();
  await expect(page.getByText('Won → Lost · Correction by staff · by settle@betpro.test')).toBeVisible();
  await expect(page.getByText('Official score was 1-2 (home and away swapped)')).toBeVisible();
  await expect(page.getByText('Corrected 1×')).toBeVisible();
});

test('players copy the team names and delete a settled ticket from My bets', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(PHONE.replace('+263', '0'));
  await page.getByLabel('Password', { exact: true }).fill('settlepass1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: /^Balance/ })).toBeVisible();
  await page.goto('/my-bets');
  const card = page.getByRole('article', { name: `Ticket ${ticketId}` });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: /^Copy Sample United - / }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Sample United - /);
  await expect(card.getByRole('button', { name: 'Copied' })).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await card.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('article', { name: `Ticket ${ticketId}` })).toHaveCount(0);
});

test('the owner deletes a player from the Players list', async ({ page }) => {
  await withDb(async (h) => {
    await h.sql`delete from users where phone = '+263771239978'`;
    await h.db.insert(users).values({ phone: '+263771239978', countryCode: 'ZW', fullName: 'Remove Me', passwordHash: await hashPassword('removeme12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
    await h.sql`delete from admin_users where email = 'boss@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'boss@betpro.test', passwordHash: await hashPassword('boss-pass-12345'), role: 'owner' });
  });
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('boss@betpro.test');
  await page.getByLabel('Password').fill('boss-pass-12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goto(`${ADMIN}/users?search=771239978`);
  await page.getByRole('row', { name: /Remove Me/ }).getByRole('link', { name: 'Delete' }).click();
  const form = page.getByRole('form', { name: 'Delete player' });
  await form.getByLabel('Reason').fill('Player asked to close the account');
  await form.getByLabel('Type DELETE to confirm').fill('delete');
  await form.getByRole('button', { name: 'Delete player' }).click();
  await expect(form.getByRole('alert')).toContainText('Type DELETE');
  await form.getByLabel('Type DELETE to confirm').fill('DELETE');
  await form.getByRole('button', { name: 'Delete player' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Player deleted' })).toBeVisible();
  expect((await withDb((h) => h.sql`select count(*)::int as n from users where phone = '+263771239978'`))[0]!.n).toBe(0);
});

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
  await expect(page.getByText('Won · Official score')).toBeVisible();
  await expect(page.getByText('FT 2-1')).toBeVisible();
  await expect(page.getByText(`Paid $${(Math.floor((400 * Math.round(odds * 1000)) / 1000) / 100).toFixed(2)}`)).toBeVisible();

  const form = page.getByRole('form', { name: 'Correct this result' });
  await form.getByLabel('Correct result').selectOption('lost');
  await form.getByLabel('Reason (kept in the history)').fill('Official score was 1-2 (home and away swapped)');
  await form.getByRole('button', { name: 'Correct' }).click();
  await expect(form.getByRole('status')).toContainText('Corrected. The ticket is now lost.');
  await page.reload();
  await expect(page.getByText('Won → Lost · Correction by staff · by settle@betpro.test')).toBeVisible();
  await expect(page.getByText('Official score was 1-2 (home and away swapped)')).toBeVisible();
  await expect(page.getByText('Corrected 1×')).toBeVisible();
});

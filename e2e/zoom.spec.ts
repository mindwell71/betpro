import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const API = 'http://localhost:4100/api';
const PHONE = '+263771239777';
const LOCAL = '0771239777';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await withDb(async (h) => {
    // TRUNCATE passes the match lock (row triggers): fine for a clean test database.
    await h.sql`truncate zoom_bet_legs, zoom_bets, zoom_matches, zoom_rounds restart identity cascade`;
    // The player keeps their wallet between the phone and desktop runs.
    await h.db.insert(users).values({ phone: PHONE, countryCode: 'ZW', fullName: 'Zoom Fan', passwordHash: await hashPassword('zoompass1', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() }).onConflictDoNothing();
    await h.db.insert(adminUsers).values({ email: 'zoom@betpro.test', passwordHash: await hashPassword('zoom-pass-1234'), role: 'admin' }).onConflictDoNothing();
  });
  const token = await adminToken(request);
  const [u] = await withDb((h) => h.sql`select id from users where phone = ${PHONE}`);
  await request.post(`${API}/admin/players/${u!.id}/wallet`, { headers: { authorization: `Bearer ${token}` }, data: { type: 'deposit', amountUsd: 50, note: 'cash', requestId: `req-${Date.now()}-zoom` } });
  // A deposit bonus another test left switched on would have to be used first (bonus first): end it.
  await withDb((h) => h.sql`update bonus_grants set expires_at = now() - interval '1 minute' where user_id = ${u!.id} and status = 'active'`);
  // The worker isn't running in tests: schedule the next rounds now.
  await request.post(`${API}/admin/zoom/tick`, { headers: { authorization: `Bearer ${token}` } });
});
test.afterAll(() =>
  withDb(async (h) => {
    await h.sql`truncate zoom_bet_legs, zoom_bets, zoom_matches, zoom_rounds restart identity cascade`;
    await h.sql`delete from app_settings where key in ('zoomFootball', 'virtualSoccer')`;
  }),
);

async function adminToken(request: import('@playwright/test').APIRequestContext) {
  return (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'zoom@betpro.test', password: 'zoom-pass-1234' } })).json()).token as string;
}

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(LOCAL);
  await page.getByLabel('Password', { exact: true }).fill('zoompass1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
}

test('players see the five leagues, the next rounds with odds, and every market', async ({ page }) => {
  await page.goto('/zoom-football');
  await expect(page.getByRole('heading', { name: 'ZOOM FOOTBALL' })).toBeVisible();
  const leagues = page.getByRole('navigation', { name: 'Leagues' });
  for (const name of ['All leagues', 'Premier League', 'La Liga', 'Serie A', 'Bundesliga', 'Ligue 1']) await expect(leagues.getByRole('button', { name })).toBeVisible();
  const next = page.getByRole('region', { name: 'English Premier League round 1' });
  await expect(next).toContainText('Kick-off in');
  await expect(next.getByRole('listitem')).toHaveCount(10);
  await expect(next.getByRole('button', { name: /to win at \d+\.\d\d/ }).first()).toBeVisible();
  // All markets of a match.
  await next.getByRole('button', { name: 'All markets ›' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'All markets' });
  for (const m of ['Full time result (1X2)', 'Double chance', 'Total goals over/under 2.5', 'Both teams to score', 'Half time result', 'Half time / full time', 'First team to score', 'Correct score']) {
    await expect(sheet.getByRole('region', { name: m })).toBeVisible();
  }
  await expect(sheet).toContainText('SHA-256');
  await sheet.getByRole('button', { name: 'Close' }).click();
  // Standings: 20 teams, nothing played yet.
  await page.getByRole('tab', { name: 'Standings' }).click();
  await leagues.getByRole('button', { name: 'Serie A' }).click();
  const table = page.getByRole('region', { name: 'Italian Serie A standings' });
  await expect(table.getByRole('row')).toHaveCount(21);
});

test('a player bets on the next round; at full time the bet is settled automatically', async ({ page, request }) => {
  await login(page);
  await page.goto('/zoom-football');
  const next = page.getByRole('region', { name: 'English Premier League round 1' });
  const first = next.getByRole('listitem').first();
  await first.getByRole('button', { name: /to win at/ }).first().click();
  await next.getByRole('listitem').nth(1).getByRole('button', { name: /^Draw in/ }).click();
  const slip = page.getByRole('region', { name: 'Zoom bet slip' });
  await expect(slip).toContainText('2');
  await slip.getByRole('button', { name: /Zoom slip/ }).click();
  await slip.getByLabel('Stake ($)').fill('2');
  await expect(slip.getByTestId('zoom-possible-win')).not.toHaveText('$0.00');
  await slip.getByRole('button', { name: /Place bet/ }).click();
  await expect(slip.getByRole('status')).toContainText(/Bet #\d+ placed/);
  await page.getByRole('tab', { name: 'My bets' }).click();
  const bets = page.getByRole('list', { name: 'My Zoom bets' });
  await expect(bets.getByRole('listitem').first()).toContainText('Open');

  // The round is played: move it into the past, then settle (the worker does this every 5 s).
  await withDb((h) => h.sql`update zoom_rounds set kickoff_at = now() - interval '10 minutes', ends_at = now() - interval '7 minutes' where id = (select min(id) from zoom_rounds)`);
  await request.post(`${API}/admin/zoom/tick`, { headers: { authorization: `Bearer ${await adminToken(request)}` } });
  await expect(bets.getByRole('listitem').first()).toContainText(/Won \$|Lost/, { timeout: 10_000 });
  await expect(bets.getByRole('listitem').first()).toContainText(/\d-\d/);
});

test('a live round shows a running clock and the score', async ({ page }) => {
  // The second round kicked off 15 minutes ago (of 30): around minute 45.
  await withDb((h) => h.sql`update zoom_rounds set kickoff_at = now() - interval '15 minutes', ends_at = now() + interval '15 minutes' where id = (select min(id) + 1 from zoom_rounds)`);
  await page.goto('/zoom-football');
  const live = page.getByRole('region', { name: 'Spanish La Liga round 1' });
  await expect(live.getByText(/LIVE \d+'/)).toBeVisible();
  await expect(live.locator('[data-testid^="score-"]').first()).toBeVisible();
});

test('"Watch live" shows the match on an animated pitch with the official score and clock', async ({ page, request }) => {
  // A Zoom round 400 s into its 30 minutes: about minute 20.
  await withDb((h) => h.sql`update zoom_rounds set kickoff_at = now() - interval '400 seconds', ends_at = now() + interval '1400 seconds' where id = (select min(id) + 2 from zoom_rounds where product = 'zoom')`);
  await page.goto('/zoom-football');
  const round = page.getByRole('region', { name: 'Italian Serie A round 1' });
  const first = round.getByRole('listitem').first();
  const name = (await first.getAttribute('aria-label'))!;
  await first.getByRole('button', { name: `Watch ${name}` }).click();
  const viewer = page.getByRole('dialog', { name: `Watch ${name}` });
  await expect(viewer.getByRole('img', { name: 'The match on the pitch' })).toBeVisible();
  await expect(viewer.getByTestId('watch-clock')).toHaveText(/^\d+'$/);
  // TV camera by default; the tactical view from above on request.
  await expect(viewer.getByRole('button', { name: 'TV view' })).toHaveAttribute('aria-pressed', 'true');
  await viewer.getByRole('button', { name: 'Pitch view' }).click();
  await expect(viewer.getByRole('button', { name: 'Pitch view' })).toHaveAttribute('aria-pressed', 'true');
  await expect(viewer.getByRole('img', { name: 'The match on the pitch' })).toBeVisible();
  await viewer.getByRole('button', { name: 'TV view' }).click();
  // The scoreboard always ends up equal to the official score (goals are played out within seconds).
  const [m] = await withDb((h) => h.sql`select m.id from zoom_matches m join zoom_rounds r on r.id = m.round_id where r.id = (select min(id) + 2 from zoom_rounds where product = 'zoom') order by m.id limit 1`);
  await expect
    .poll(async () => {
      const d = await (await request.get(`${API}/v1/zoom/matches/${m!.id}`)).json();
      const shown = await viewer.getByTestId('watch-score').innerText();
      return shown.replace(/\s/g, '') === `${d.score.home}-${d.score.away}`;
    }, { timeout: 15_000 })
    .toBe(true);
  await viewer.getByRole('button', { name: 'Close' }).click();
  await expect(viewer).toBeHidden();
  // Upcoming matches can be watched too (the line-up until kick-off).
  await page.getByRole('region', { name: 'German Bundesliga round 1' }).getByRole('button', { name: /^Watch / }).first().click();
  await expect(page.getByRole('dialog', { name: /^Watch / }).getByTestId('watch-clock')).toContainText('Kick-off in');
});

test('staff see the report, the schedule (no results before full time), and edit teams', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'Admin covered on desktop');
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('zoom@betpro.test');
  await page.getByLabel('Password').fill('zoom-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByRole('link', { name: 'Zoom Football' }).first().click();
  await expect(page.getByRole('heading', { name: 'Zoom Football' })).toBeVisible();
  await expect(page.getByTestId('zoom-Bets')).not.toHaveText('0');
  await expect(page.getByLabel('Match length (seconds)')).toHaveValue('1800');
  await page.getByRole('link', { name: 'Schedule' }).click();
  await expect(page.getByText(/hash [0-9a-f]{16}/).first()).toBeVisible();
  await page.getByRole('link', { name: 'Leagues & teams' }).click();
  const arsenal = page.getByRole('form', { name: 'Edit Arsenal' });
  await arsenal.getByLabel('Rating').fill('91');
  await arsenal.getByRole('button', { name: 'Save' }).click();
  await expect(arsenal.getByRole('status')).toBeVisible();
});

test('Virtual Soccer: the same teams in their own leagues, 1.5-minute halves; bets go on its own slip', async ({ page, request }) => {
  // Round 1 was scheduled when this file started; the Zoom tests before this one can outlast its betting window.
  await withDb((h) => h.sql`update zoom_rounds set kickoff_at = kickoff_at + d, ends_at = ends_at + d from (select interval '5 minutes' + (now() - min(kickoff_at)) as d from zoom_rounds where product = 'virtual') s where product = 'virtual'`);
  await login(page);
  await page.goto('/virtual');
  await expect(page.getByRole('heading', { name: 'VIRTUAL SOCCER' })).toBeVisible();
  await expect(page.getByText('1.5-minute halves')).toBeVisible();
  const next = page.getByRole('region', { name: 'English Premier League round 1' });
  await expect(next.getByRole('listitem')).toHaveCount(10);
  await next.getByRole('listitem').first().getByRole('button', { name: /to win at/ }).first().click();
  const slip = page.getByRole('region', { name: 'Virtual bet slip' });
  await slip.getByRole('button', { name: /Virtual slip/ }).click();
  await slip.getByLabel('Stake ($)').fill('1');
  await slip.getByRole('button', { name: /Place bet/ }).click();
  await expect(slip.getByRole('status')).toContainText(/Bet #\d+ placed/);
  await page.getByRole('tab', { name: 'My bets' }).click();
  await expect(page.getByRole('list', { name: 'My Virtual bets' }).getByText(/^Bet #\d+$/)).toHaveCount(1);
  // Halfway through the second half of a live round: around minute 67.
  await withDb((h) => h.sql`update zoom_rounds set kickoff_at = now() - interval '135 seconds', ends_at = now() + interval '45 seconds' where id = (select min(id) from zoom_rounds where product = 'virtual')`);
  await page.getByRole('tab', { name: 'Matches' }).click();
  await expect(page.getByRole('region', { name: 'English Premier League round 1' }).getByText(/LIVE (6\d|7\d)'/)).toBeVisible({ timeout: 8000 });
  // Staff have a Virtual Soccer section with its own settings, including a half-time pause.
  void request;
});

test('staff manage Virtual Soccer separately', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'Admin covered on desktop');
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('zoom@betpro.test');
  await page.getByLabel('Password').fill('zoom-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByRole('link', { name: 'Virtual Soccer' }).first().click();
  await expect(page.getByRole('heading', { name: 'Virtual Soccer' })).toBeVisible();
  await expect(page.getByTestId('zoom-Bets')).not.toHaveText('0');
  await page.getByLabel('Half-time pause (seconds)').fill('10');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('status')).toContainText('Saved');
  await expect(page.getByLabel('Half-time pause (seconds)')).toHaveValue('10');
  // Zoom Football keeps its own settings.
  await page.getByRole('link', { name: 'Zoom Football' }).first().click();
  await expect(page.getByLabel('Half-time pause (seconds)')).toHaveValue('0');
});

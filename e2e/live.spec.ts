import { expect, test } from '@playwright/test';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

test.describe.configure({ mode: 'serial' });
// Live pages refresh themselves every 15 seconds: allow time for a few refreshes.
test.setTimeout(90_000);

test.beforeAll(async () => {
  await clearFixtures();
  await insertSampleFixtures();
});

const liveId = () => withDb(async (h) => (await h.sql`select e.id from events e join teams t on t.id = e.home_team_id where t.name = 'Placeholder FC'`)[0]!.id as number);
const upcomingId = () => withDb(async (h) => (await h.sql`select e.id from events e join teams t on t.id = e.home_team_id where t.name = 'Sample United'`)[0]!.id as number);

test('"more markets" opens the match page with every market', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: '+12 more markets' }).first().click();
  await expect(page).toHaveURL(/\/match\/\d+$/);
  await expect(page.getByRole('heading', { name: 'Sample United' })).toBeVisible();
  for (const m of ['Match result', 'Total goals', 'Both teams to score']) await expect(page.getByRole('region', { name: m, exact: true })).toBeVisible();
  await page.getByRole('region', { name: 'Total goals', exact: true }).getByRole('button', { name: /Over 2.5 at 1.90/ }).click();
  await expect(page.getByRole('region', { name: 'Total goals', exact: true }).getByRole('button', { name: /Over 2.5 at 1.90/ })).toHaveAttribute('aria-pressed', 'true');
});

test('live: prices lock after a goal and unlock by themselves', async ({ page }) => {
  const id = await liveId();
  // Give the live match the full set of markets for this test.
  await withDb(async (h) => {
    const [m] = await h.sql`insert into markets (event_id, key, name) values (${id}, 'over_under_2_5', 'Total goals 2.5') on conflict (event_id, key) do update set open = true returning id`;
    await h.sql`delete from selections where market_id = ${m!.id}`;
    await h.sql`insert into selections (market_id, label, name, odds, sort_order) values (${m!.id}, 'Over', 'Over 2.5', '2.100', 0), (${m!.id}, 'Under', 'Under 2.5', '1.700', 1)`;
    await h.sql`update events set home_score = 2, away_score = 0, score_changed_at = now() where id = ${id}`;
  });
  await page.goto(`/match/${id}`);
  await expect(page.getByRole('status').filter({ hasText: 'Prices are locked' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Placeholder FC locked' })).toBeDisabled();

  // A minute later the goal lock lifts: the page refreshes itself. At 2-0 the leading team's win stays
  // locked (big lead), while the draw and the other team reopen.
  await withDb((h) => h.sql`update events set score_changed_at = now() - interval '2 minutes' where id = ${id}`);
  await expect(page.getByRole('status').filter({ hasText: 'Prices are locked' })).toHaveCount(0, { timeout: 25_000 });
  await expect(page.getByRole('button', { name: 'Placeholder FC locked' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /Example Town at/ })).toBeEnabled();
  // The other team pulls one back (2-1): the leading team's win unlocks by itself.
  await withDb((h) => h.sql`update events set away_score = 1 where id = ${id}`);
  await expect(page.getByRole('button', { name: /Placeholder FC at 1.80/ })).toBeEnabled({ timeout: 25_000 });
  // Back to 2-0 for the next test.
  await withDb((h) => h.sql`update events set away_score = 0 where id = ${id}`);
});

test('live: a market the score has decided disappears by itself', async ({ page }) => {
  const id = await liveId();
  await page.goto(`/match/${id}`);
  await expect(page.getByRole('button', { name: /^Over 2\.5 at/ })).toBeVisible();
  // Third goal: Over/Under 2.5 is decided.
  await withDb((h) => h.sql`update events set home_score = 2, away_score = 1, score_changed_at = now() - interval '2 minutes' where id = ${id}`);
  await expect(page.getByRole('button', { name: /^Over 2\.5 at/ })).toHaveCount(0, { timeout: 25_000 });
  await expect(page.getByRole('region', { name: 'Match result' })).toBeVisible();
});

test('before kick-off nothing is locked', async ({ page }) => {
  await page.goto(`/match/${await upcomingId()}`);
  await expect(page.getByRole('button', { name: /locked/ })).toHaveCount(0);
});

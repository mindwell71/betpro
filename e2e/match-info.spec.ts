import { expect, test } from '@playwright/test';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

/** Match information stored by the worker (test data in the API-Football shape we keep). */
test.describe.configure({ mode: 'serial' });

let eventId = 0;

test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  await clearFixtures();
  await insertSampleFixtures();
  await withDb(async (h) => {
    const [ev] = await h.sql`select e.id, e.competition_id, e.home_team_id, e.away_team_id from events e join teams t on t.id = e.home_team_id where t.name = 'Sample United'`;
    eventId = ev!.id;
    await h.sql`update teams set external_id = 'h1', venue_name = 'Sample Park', venue_city = 'Sampletown' where id = ${ev!.home_team_id}`;
    await h.sql`update teams set external_id = 'a1' where id = ${ev!.away_team_id}`;
    const events = [
      { minute: 12, side: 'home', type: 'goal', player: 'A. Striker', assist: 'B. Winger' },
      { minute: 30, side: 'away', type: 'yellow', player: 'C. Defender' },
      { minute: 46, side: 'away', type: 'sub', player: 'D. Fresh', assist: 'E. Tired' },
    ];
    const stats = [
      { type: 'Ball Possession', home: '61%', away: '39%' },
      { type: 'Shots on Goal', home: '5', away: '2' },
    ];
    const row = (rank: number, teamId: string, team: string, points: number) => ({ rank, teamId, team, played: 10, won: 6, drawn: 2, lost: 2, gf: 18, ga: 9, gd: 9, points });
    const table = [{ name: 'Table', rows: [row(1, 'h1', 'Sample United', 26), row(2, 'x1', 'Middle Rovers', 21), row(3, 'a1', 'Demo City', 19)] }];
    await h.sql`update events set match_events = ${JSON.stringify(events)}::jsonb, match_stats = ${JSON.stringify(stats)}::jsonb where id = ${eventId}`;
    await h.sql`update competitions set standings = ${JSON.stringify(table)}::jsonb where id = ${ev!.competition_id}`;
  });
});

test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

test('the match page shows the stadium, match events, statistics and the league table', async ({ page }) => {
  await page.goto(`/match/${eventId}`);
  await expect(page.getByText('Stadium: Sample Park, Sampletown')).toBeVisible();
  const evs = page.getByRole('region', { name: 'Match events' });
  await expect(evs.getByRole('listitem')).toHaveCount(3);
  await expect(evs.getByRole('listitem').first()).toContainText('A. Striker');
  await expect(evs.getByRole('listitem').first()).toContainText("12'");
  await expect(evs).toContainText('for E. Tired');
  const stats = page.getByRole('region', { name: 'Statistics' });
  await expect(stats).toContainText('Possession');
  await expect(stats).toContainText('61%');
  await expect(stats).toContainText('Shots on target');
  const table = page.getByRole('region', { name: 'League table' });
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table.locator('tr[aria-current="true"]')).toHaveCount(2); // both teams highlighted
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/match-info.png`, fullPage: true });
});

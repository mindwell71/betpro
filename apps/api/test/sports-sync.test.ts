import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { competitions, createDb, eq, events, markets, runMigrations, selections, syncRuns, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig, type AppConfig } from '../src/config';
import { ApiFootballClient, ApiFootballError, mapStatus, parseLiveMarkets, parseMarkets, type AfFixture } from '../src/sports-data/api-football.client';
import { mergeBookmakers, SportsSyncService } from '../src/sports-data/sports-sync.service';
import { BettingService } from '../src/betting/betting.service';

/** Responses below follow the API-Football v3 format; the teams and leagues are test data. */
const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
const tomorrow = new Date(Date.now() + 86_400_000).toISOString();

const fixture = (over: Partial<{ id: number; status: string; date: string; goals: [number | null, number | null]; ft: [number | null, number | null]; league: number }> = {}): AfFixture => ({
  fixture: { id: over.id ?? 1001, date: over.date ?? tomorrow, status: { short: over.status ?? 'NS', elapsed: null } },
  league: { id: over.league ?? 39, name: 'Test Premier League', country: 'Testland', season: 2026 },
  teams: { home: { id: 1, name: 'Northside FC', logo: 'https://media.api-sports.io/football/teams/1.png' }, away: { id: 2, name: 'Southside United', logo: null } },
  goals: { home: over.goals?.[0] ?? null, away: over.goals?.[1] ?? null },
  score: { fulltime: { home: over.ft?.[0] ?? null, away: over.ft?.[1] ?? null } },
});

const oddsItem = (fixtureId = 1001, homeOdd = '2.10') => ({
  fixture: { id: fixtureId },
  bookmakers: [
    {
      id: 8,
      name: 'Bet365',
      bets: [
        { id: 1, name: 'Match Winner', values: [{ value: 'Home', odd: homeOdd }, { value: 'Draw', odd: '3.30' }, { value: 'Away', odd: '3.60' }] },
        { id: 5, name: 'Goals Over/Under', values: [{ value: 'Over 1.5', odd: '1.30' }, { value: 'Over 2.5', odd: '1.90' }, { value: 'Under 2.5', odd: '1.95' }] },
        { id: 8, name: 'Both Teams Score', values: [{ value: 'Yes', odd: '1.75' }, { value: 'No', odd: '2.05' }] },
        { id: 12, name: 'Double Chance', values: [{ value: 'Home/Draw', odd: '1.30' }] },
      ],
    },
  ],
});

const json = (body: unknown, remaining = '70000') =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'x-ratelimit-requests-remaining': remaining } });
const page = <T>(response: T[], total = 1) => ({ errors: [], results: response.length, paging: { current: 1, total }, response });

describe('API-Football client', () => {
  it('authenticates with x-apisports-key and tracks the remaining quota', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(page([fixture()]), '99'));
    const c = new ApiFootballClient({ key: 'k-123', baseUrl: 'https://v3.football.api-sports.io' }, fetchMock);
    await c.fixturesByDate('2026-12-01');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('https://v3.football.api-sports.io/fixtures?date=2026-12-01&timezone=UTC');
    expect(init.headers['x-apisports-key']).toBe('k-123');
    expect(c.remaining).toBe(99);
  });
  it('raises API errors (e.g. a bad key) instead of silently importing nothing', async () => {
    const c = new ApiFootballClient({ key: 'bad', baseUrl: 'https://x.test' }, vi.fn().mockResolvedValue(json({ errors: { token: 'Error/Missing application key.' }, response: [] })));
    await expect(c.liveFixtures()).rejects.toThrow(ApiFootballError);
  });
});

describe('mapping', () => {
  it('maps statuses', () => {
    expect(['NS', 'TBD'].map(mapStatus)).toEqual(['scheduled', 'scheduled']);
    expect(['1H', 'HT', '2H', 'ET', 'P'].map(mapStatus)).toEqual(Array(5).fill('live'));
    expect(['FT', 'AET', 'PEN'].map(mapStatus)).toEqual(['finished', 'finished', 'finished']);
    expect(mapStatus('PST')).toBe('postponed');
    expect(['CANC', 'ABD', 'AWD', 'WO'].map(mapStatus)).toEqual(Array(4).fill('cancelled'));
  });
  it('automatic markets need complete outcomes; a lone leftover line is still offered (settled by staff)', () => {
    const parsed = parseMarkets(oddsItem().bookmakers[0]!.bets);
    expect(parsed.map((m) => m.key)).toEqual(['1x2', 'over_under_2_5', 'af_5', 'btts']);
    expect(parsed[2]).toMatchObject({ name: 'Goals Over/Under (more lines)', selections: [{ name: 'Over 1.5', odds: 1.3 }] });
    expect(parsed[0]!.selections.map((s) => [s.label, s.odds])).toEqual([['1', 2.1], ['X', 3.3], ['2', 3.6]]);
    expect(parsed[1]!.selections.map((s) => s.label)).toEqual(['Over', 'Under']);
    expect(parseMarkets([{ id: 1, name: 'Match Winner', values: [{ value: 'Home', odd: '0.5' }, { value: 'Draw', odd: '3' }, { value: 'Away', odd: '3' }] }])).toEqual([]);
  });
  it('imports every other bet as a staff market, with stable short labels', () => {
    const long = 'Bartholomew Featherstonehaugh-Smythe';
    const bets = [
      { id: 1, name: 'Match Winner', values: [{ value: 'Home', odd: '2.10' }, { value: 'Draw', odd: '3.30' }, { value: 'Away', odd: '3.60' }] },
      { id: 45, name: 'Corners Over Under', values: [{ value: 'Over 9.5', odd: '1.90' }, { value: 'Under 9.5', odd: '1.85' }, { value: 'Over 9.5', odd: '1.95' }] },
      { id: 92, name: 'Anytime Goal Scorer', values: [{ value: long, odd: '3.50' }, { value: 'J. Doe', odd: '0.90' }, { value: 'A.\u0007 Smith', odd: '4.00' }] },
      { id: 93, name: 'One option only', values: [{ value: 'Yes', odd: '1.50' }] },
    ];
    const parsed = parseMarkets(bets);
    expect(parsed.map((m) => m.key)).toEqual(['1x2', 'af_45', 'af_92']); // a market needs 2+ priced options
    const corners = parsed.find((m) => m.key === 'af_45')!;
    expect(corners).toMatchObject({ name: 'Corners Over Under', isMain: false });
    expect(corners.selections.map((s) => [s.label, s.odds])).toEqual([['Over 9.5', 1.9], ['Under 9.5', 1.85]]); // duplicates dropped
    const scorers = parsed.find((m) => m.key === 'af_92')!.selections;
    expect(scorers.map((s) => s.name)).toEqual([long, 'A. Smith']); // invalid odds and control characters removed
    expect(scorers[0]!.label).toMatch(/^#[0-9a-f]{8}$/); // long names get a short label…
    expect(parseMarkets(bets).find((m) => m.key === 'af_92')!.selections[0]!.label).toBe(scorers[0]!.label); // …the same every import
  });

  it('a bet our rule cannot read is still offered, settled by staff (main markets are not)', () => {
    const parsed = parseMarkets([
      { id: 4, name: 'Asian Handicap', values: [{ value: 'Home -0.25', odd: '1.90' }, { value: 'Away -0.25', odd: '1.95' }] },
      { id: 1, name: 'Match Winner', values: [{ value: 'Draw', odd: '3.00' }, { value: 'Away', odd: '3.00' }] },
    ]);
    expect(parsed.map((m) => m.key)).toEqual(['af_4']);
    expect(parsed[0]!.selections.map((s) => s.name)).toEqual(['Home -0.25', 'Away -0.25']);
  });

  it('uses every bookmaker: the preferred one first, others fill the markets it lacks', () => {
    const bet365 = oddsItem().bookmakers[0]!;
    const other = { id: 11, name: 'Other book', bets: [
      { id: 1, name: 'Match Winner', values: [{ value: 'Home', odd: '9.00' }, { value: 'Draw', odd: '3.00' }, { value: 'Away', odd: '3.00' }] },
      { id: 5, name: 'Goals Over/Under', values: [{ value: 'Over 3.5', odd: '2.50' }, { value: 'Under 3.5', odd: '1.50' }] },
    ] };
    const merged = mergeBookmakers([other, bet365], 8);
    expect(merged.find((m) => m.key === '1x2')!.selections[0]!.odds).toBe(2.1); // the preferred bookmaker's price
    expect(merged.map((m) => m.key).sort()).toEqual(['1x2', 'af_5', 'btts', 'over_under_2_5', 'over_under_3_5']);
    // A small league the preferred bookmaker does not cover still gets odds.
    expect(mergeBookmakers([other], 8).map((m) => m.key)).toEqual(['1x2', 'over_under_3_5']);
  });
  it('takes double chance and every goal line', () => {
    const parsed = parseMarkets([
      { id: 5, name: 'Goals Over/Under', values: ['0.5', '1.5', '2.5', '3.5', '4.5', '5.5'].flatMap((l) => [{ value: `Over ${l}`, odd: '1.80' }, { value: `Under ${l}`, odd: '2.00' }]) },
      { id: 12, name: 'Double Chance', values: [{ value: 'Home/Draw', odd: '1.30' }, { value: 'Home/Away', odd: '1.25' }, { value: 'Draw/Away', odd: '2.10' }] },
    ]);
    expect(parsed.map((m) => m.key)).toEqual(['over_under_0_5', 'over_under_1_5', 'over_under_2_5', 'over_under_3_5', 'over_under_4_5', 'over_under_5_5', 'double_chance']);
    expect(parsed[3]).toMatchObject({ name: 'Total goals 3.5', selections: [{ label: 'Over', name: 'Over 3.5', odds: 1.8 }, { label: 'Under', name: 'Under 3.5', odds: 2 }] });
    expect(parsed[6]!.selections.map((s) => [s.label, s.name, s.odds])).toEqual([['1X', 'Home or draw', 1.3], ['12', 'Home or away', 1.25], ['X2', 'Draw or away', 2.1]]);
  });
  it('takes the other markets that can be settled from the score; corners become a staff market', () => {
    const v = (pairs: [string, string][]) => pairs.map(([value, odd]) => ({ value, odd }));
    const parsed = parseMarkets([
      { id: 2, name: 'Home/Away', values: v([['Home', '1.60'], ['Away', '2.30']]) },
      { id: 13, name: 'First Half Winner', values: v([['Home', '2.80'], ['Draw', '2.00'], ['Away', '4.10']]) },
      { id: 7, name: 'HT/FT Double', values: v([['Home/Home', '3.10'], ['Draw/Away', '9.50']]) },
      { id: 10, name: 'Exact Score', values: v([['1:0', '7.00'], ['2:1', '8.50'], ['bad', '2']]) },
      { id: 4, name: 'Asian Handicap', values: v([['Home -1.5', '2.40'], ['Away +1.5', '1.55'], ['Home -0.25', '1.90'], ['Away +0.25', '1.90'], ['Home +1', '1.30']]) },
      { id: 6, name: 'Goals Over/Under First Half', values: v([['Over 0.5', '1.40'], ['Under 0.5', '2.75'], ['Over 1.5', '3.00']]) },
      { id: 45, name: 'Corners Over Under', values: v([['Over 9.5', '1.90'], ['Under 9.5', '1.90']]) },
      { id: 26, name: 'Results/Both Teams Score', values: v([['Home/Yes', '4.50'], ['Draw/No', '9.00']]) },
    ]);
    // Lines the automatic rule can't take (quarter and lone lines, unreadable scores) come along as "(more lines)" staff markets.
    expect(parsed.map((m) => m.key)).toEqual(['dnb', '1h_1x2', 'htft', 'correct_score', 'af_10', 'ah_m1_5', 'af_4', 'over_under_1h_0_5', 'af_6', 'af_45', 'result_btts']);
    expect(parsed.find((m) => m.key === 'af_4')!.selections.map((s) => s.name)).toEqual(['Home -0.25', 'Away +0.25', 'Home +1']);
    expect(parsed.find((m) => m.key === 'ah_m1_5')!.selections.map((s) => [s.label, s.odds])).toEqual([['1', 2.4], ['2', 1.55]]);
    expect(parsed.find((m) => m.key === 'htft')!.selections.map((s) => s.label)).toEqual(['1/1', 'X/2']);
    expect(parsed.find((m) => m.key === 'correct_score')!.selections.map((s) => s.label)).toEqual(['1:0', '2:1']);
  });
});

describe('sync into the database', () => {
  let app: NestFastifyApplication;
  let handle: DbHandle;
  let config: AppConfig;
  let fetchMock: ReturnType<typeof vi.fn>;
  let sync: SportsSyncService;

  beforeAll(async () => {
    handle = createDb(TEST_DB, { max: 2 });
    await runMigrations(handle.db);
    config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, API_FOOTBALL_DAYS_AHEAD: '0', API_FOOTBALL_KEY: 'k', SYNC_OPERATING_HOURS: '00-24' });
    app = await createApp(config);
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await handle?.close();
  });
  beforeEach(async () => {
    await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, selections, markets, events, teams, competitions, sports restart identity cascade`;
    fetchMock = vi.fn().mockImplementation(async () => json(page([])));
    const client = new ApiFootballClient({ key: 'k', baseUrl: 'https://v3.football.api-sports.io' }, fetchMock);
    sync = new SportsSyncService(handle, config, client, app.get(BettingService));
  });

  it('imports fixtures and odds, and updates prices on the next run', async () => {
    fetchMock.mockResolvedValueOnce(json(page([fixture()])));
    expect(await sync.syncFixtures()).toEqual({ fixtures: 1 });
    fetchMock.mockResolvedValueOnce(json(page([oddsItem()])));
    expect(await sync.syncOddsNear()).toMatchObject({ priced: 1, pages: 2 });
    const oddsUrl = String(fetchMock.mock.calls.find((c) => String(c[0]).includes('/odds?'))![0]);
    expect(oddsUrl).not.toContain('bookmaker'); // every bookmaker, worldwide

    const [ev] = await handle.db.select().from(events);
    expect(ev).toMatchObject({ status: 'scheduled', provider: 'api-football', externalId: '1001' });
    expect((await handle.db.select().from(markets)).map((m) => m.key).sort()).toEqual(['1x2', 'af_5', 'btts', 'over_under_2_5']); // af_5: the lone "Over 1.5" line, settled by staff

    fetchMock.mockResolvedValueOnce(json(page([oddsItem(1001, '2.25')])));
    await sync.syncOddsNear();
    const home = (await handle.db.select().from(selections)).find((s) => s.label === '1');
    expect(home!.odds).toBe('2.250');
    // Upserts, not duplicates (3 + 2 + 2 + the lone Over 1.5).
    expect(await handle.db.select().from(selections)).toHaveLength(8);

    const pub = (await app.inject({ method: 'GET', url: '/api/v1/matches' })).json().data[0];
    expect(pub).toMatchObject({ home: { name: 'Northside FC' }, mainMarket: { key: '1x2' } });
    const runs = await handle.db.select().from(syncRuns);
    expect(runs.every((r) => r.ok)).toBe(true);
  });

  it('imports every country and its leagues, keeping staff choices on the next import', async () => {
    const leagues = [
      { league: { id: 39, name: 'Test Premier League', type: 'League', logo: 'https://media.api-sports.io/football/leagues/39.png' }, country: { name: 'Testland', code: 'TL', flag: 'https://media.api-sports.io/flags/tl.svg' } },
      { league: { id: 45, name: 'Test Cup', type: 'Cup', logo: null }, country: { name: 'Testland', code: 'TL', flag: null } },
      { league: { id: 1, name: 'Test World Cup', type: 'Cup', logo: null }, country: { name: 'World', code: null, flag: null } },
    ];
    fetchMock.mockResolvedValueOnce(json(page(leagues)));
    expect(await sync.syncLeagues()).toEqual({ leagues: 3, countries: 2 });
    // All leagues, not only those with a season running today.
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/leagues$/);
    const rows = await handle.db.select().from(competitions);
    expect(rows.find((c) => c.externalId === '39')).toMatchObject({ name: 'Test Premier League', countryName: 'Testland', countryCode: 'TL', leagueType: 'League', top: false });
    expect(rows.find((c) => c.externalId === '1')!.countryName).toBeNull();

    await handle.db.update(competitions).set({ top: true, active: false });
    fetchMock.mockResolvedValueOnce(json(page(leagues)));
    await sync.syncLeagues();
    expect((await handle.db.select().from(competitions)).every((c) => c.top && !c.active)).toBe(true);
    expect(await handle.db.select().from(competitions)).toHaveLength(3);
  });

  it('the hourly check imports leagues only when the last good import is over a day old', async () => {
    const one = [{ league: { id: 39, name: 'Test Premier League', type: 'League', logo: null }, country: { name: 'Testland', code: 'TL', flag: null } }];
    // A failed try is retried at the next check, not a day later.
    fetchMock.mockResolvedValueOnce(new Response('oops', { status: 500 }));
    await expect(sync.syncLeaguesIfDue()).rejects.toThrow();
    fetchMock.mockResolvedValueOnce(json(page(one)));
    expect(await sync.syncLeaguesIfDue()).toEqual({ leagues: 1, countries: 1 });
    const calls = fetchMock.mock.calls.length;
    expect(await sync.syncLeaguesIfDue()).toEqual({ skipped: 'imported in the last day' });
    expect(fetchMock.mock.calls.length).toBe(calls); // no request spent
    await handle.sql`update sync_runs set finished_at = now() - interval '25 hours' where job = 'leagues'`;
    fetchMock.mockResolvedValueOnce(json(page(one)));
    expect(await sync.syncLeaguesIfDue()).toEqual({ leagues: 1, countries: 1 });
  });

  it('respects the league filter', async () => {
    const filtered = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, API_FOOTBALL_DAYS_AHEAD: '0', API_FOOTBALL_KEY: 'k', SYNC_OPERATING_HOURS: '00-24', API_FOOTBALL_LEAGUES: '140' });
    const s = new SportsSyncService(handle, filtered, new ApiFootballClient({ key: 'k', baseUrl: 'https://x.test' }, fetchMock), app.get(BettingService));
    fetchMock.mockResolvedValueOnce(json(page([fixture({ id: 1, league: 39 }), fixture({ id: 2, league: 140 })])));
    expect(await s.syncFixtures()).toEqual({ fixtures: 1 });
  });

  it('stores the 90-minute score for finished matches and settles tickets', async () => {
    fetchMock.mockResolvedValueOnce(json(page([fixture()])));
    await sync.syncFixtures();
    await handle.sql`update events set starts_at = now() - interval '3 hours'`;
    fetchMock.mockResolvedValueOnce(json(page([fixture({ status: 'AET', goals: [2, 1], ft: [1, 1], date: new Date(Date.now() - 3 * 3_600_000).toISOString() })])));
    const res = await sync.syncResults();
    expect(res).toMatchObject({ results: 1 });
    const [ev] = await handle.db.select().from(events);
    expect(ev).toMatchObject({ status: 'finished', homeScore: 2, awayScore: 1, regulationHomeScore: 1, regulationAwayScore: 1, providerStatus: 'AET' });
    expect(String(fetchMock.mock.calls[1]![0])).toContain('ids=1001');
  });

  it('carries on from the page where the last odds run stopped, so every day is reached', async () => {
    const capped = new SportsSyncService(handle, { ...config, API_FOOTBALL_MAX_ODDS_PAGES: 2 }, new ApiFootballClient({ key: 'k', baseUrl: 'https://v3.football.api-sports.io' }, fetchMock), app.get(BettingService));
    fetchMock.mockImplementation(async () => json(page([], 3)));
    expect(await capped.syncOddsNear()).toMatchObject({ pages: 2, pageCap: true });
    const pagesOf = () => fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/odds?')).map((u) => `${new URL(u).searchParams.get('date')}#${new URL(u).searchParams.get('page')}`);
    const [today, tomorrow] = [0, 1].map((d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10));
    expect(pagesOf()).toEqual([`${today}#1`, `${today}#2`]);
    fetchMock.mockClear();
    await capped.syncOddsNear(); // today page 3, then tomorrow
    expect(pagesOf()).toEqual([`${today}#3`, `${tomorrow}#1`]);
    fetchMock.mockClear();
    await capped.syncOddsNear();
    expect(pagesOf()).toEqual([`${tomorrow}#2`, `${tomorrow}#3`]);
    fetchMock.mockClear();
    expect(await capped.syncOddsNear()).toMatchObject({ pageCap: true }); // a full round done: back to today page 1
    expect(pagesOf()).toEqual([`${today}#1`, `${today}#2`]);
  });

  it('stops calling the API when the daily quota is used up', async () => {
    fetchMock.mockImplementation(async () => json(page([oddsItem()], 5), '0'));
    fetchMock.mockResolvedValueOnce(json(page([fixture()]), '0'));
    await sync.syncFixtures();
    const res = await sync.syncOddsNear();
    expect(res).toMatchObject({ budgetPaused: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('applies live odds, suspends blocked matches, and keeps prices fresh', async () => {
    fetchMock.mockResolvedValueOnce(json(page([fixture({ status: '1H' })])));
    await sync.syncFixtures();
    const live = {
      fixture: { id: 1001, status: { long: 'First Half', elapsed: 23 } },
      teams: { home: { id: 1, goals: 1 }, away: { id: 2, goals: 0 } },
      status: { stopped: false, blocked: false, finished: false },
      update: new Date().toISOString(),
      odds: [
        { id: 59, name: 'Fulltime Result', values: [{ value: 'Home', odd: '1.75', suspended: false }, { value: 'Draw', odd: '3.60', suspended: false }, { value: 'Away', odd: '5.50', suspended: true }] },
        { id: 36, name: 'Over/Under Line', values: [{ value: 'Over', odd: '1.90', handicap: '2.5', suspended: false }, { value: 'Under', odd: '1.90', handicap: '2.5', suspended: false }, { value: 'Over', odd: '1.30', handicap: '1.5' }] },
      ],
    };
    fetchMock.mockResolvedValueOnce(json(page([live])));
    expect(await sync.syncLiveOdds()).toEqual({ matches: 1, priced: 1 });
    const [ev] = await handle.db.select().from(events);
    expect(ev!.liveOddsUpdatedAt).not.toBeNull();
    expect(ev).toMatchObject({ homeScore: 1, awayScore: 0, elapsedMinutes: 23 }); // from the same response
    const sels = await handle.db.select().from(selections);
    expect(sels.find((s) => s.label === '2')).toMatchObject({ odds: '5.500', open: false }); // suspended by the bookmaker
    expect(sels.find((s) => s.label === 'Over')).toMatchObject({ odds: '1.900', open: true });

    fetchMock.mockResolvedValueOnce(json(page([{ ...live, status: { stopped: false, blocked: true, finished: false } }])));
    await sync.syncLiveOdds();
    expect((await handle.db.select().from(markets)).every((m) => !m.open)).toBe(true);
  });

  it('takes every in-play market: goal lines, double chance, and the rest as staff markets', () => {
    const parsed = parseLiveMarkets([
      { id: 36, name: 'Over/Under Line', values: [{ value: 'Over', odd: '1.5', handicap: '3.5' }, { value: 'Under', odd: '2.4', handicap: '3.5', suspended: true }, { value: 'Over', odd: '3', handicap: '5.5' }, { value: 'Under', odd: '1.3', handicap: '5.5' }, { value: 'Over', odd: '2', handicap: '3.25' }, { value: 'Under', odd: '1.8', handicap: '3.25' }] },
      { id: 50, name: 'Double Chance', values: [{ value: 'Home/Draw', odd: '1.2' }, { value: 'Home/Away', odd: '1.3' }, { value: 'Draw/Away', odd: '2.6' }] },
      { id: 22, name: 'Total Corners', values: [{ value: 'Over', odd: '1.9', handicap: '10.5' }, { value: 'Under', odd: '1.8', handicap: '10.5', suspended: true }, { value: 'Exactly', odd: '0.5', handicap: '10' }] },
      { id: 23, name: 'One option', values: [{ value: 'Yes', odd: '1.5' }] },
    ]);
    expect(parsed.map((m) => m.key)).toEqual(['over_under_3_5', 'over_under_5_5', 'double_chance', 'af_l22']); // quarter lines are skipped
    expect(parsed[0]!.suspended).toEqual(['Under']);
    const corners = parsed.find((m) => m.key === 'af_l22')!;
    expect(corners.selections.map((s) => [s.name, s.odds])).toEqual([['Over 10.5', 1.9], ['Under 10.5', 1.8]]);
    expect(corners.suspended).toEqual(['Under 10.5']);
  });

  it('upcoming matches that came back with few markets are fetched again on their own', async () => {
    const soon = new Date(Date.now() + 3 * 3_600_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(page([fixture({ date: soon })])));
    await sync.syncFixtures();
    // The by-date page has only the match result; the match on its own has more markets.
    const thinItem = { fixture: { id: 1001 }, bookmakers: [{ id: 8, name: 'Bet365', bets: [oddsItem().bookmakers[0]!.bets[0]!] }] };
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(json(page([thinItem]))); // today
    fetchMock.mockResolvedValueOnce(json(page([]))); // tomorrow
    fetchMock.mockResolvedValueOnce(json(page([oddsItem()]))); // the match on its own
    const res = await sync.syncOddsNear();
    expect(res).toMatchObject({ priced: 1, thinMatches: 1, filled: 1 });
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls[2]).toMatch(/\/odds\?fixture=1001$/);
    const open = await handle.db.select().from(markets);
    expect(open.filter((m) => m.open).length).toBeGreaterThan(1);
    // Not asked again within 3 hours.
    fetchMock.mockClear();
    fetchMock.mockImplementation(async () => json(page([thinItem])));
    expect(await sync.syncOddsNear()).toMatchObject({ thinMatches: 1, filled: 0 });
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes('fixture=')).length).toBe(0);
    // The thinner by-date page did not close the markets the match's own fetch brought in.
    expect((await handle.db.select().from(markets)).filter((m) => m.open).length).toBe(open.filter((m) => m.open).length);
    const st = await sync.status();
    expect(st.catalogue).toMatchObject({ upcomingMatches: 1, withOdds: 1 });
  });

  it('head to head: fetched once a day for matches in the next 48 h, with each team’s recent results', async () => {
    const soon = new Date(Date.now() + 5 * 3_600_000).toISOString();
    const lastWeek = new Date(Date.now() - 7 * 86_400_000).toISOString();
    // An earlier finished meeting we already have (gives both teams a recent result), and the match itself.
    fetchMock.mockResolvedValueOnce(json(page([fixture({ id: 900, date: lastWeek, status: 'FT', goals: [3, 1], ft: [3, 1] }), fixture({ date: soon })])));
    await sync.syncFixtures();
    fetchMock.mockClear();
    const met = (id: number, date: string, hg: number, ag: number, status = 'FT'): AfFixture => ({ ...fixture({ id, date, status, goals: [hg, ag] }), league: { id: 39, name: 'Test Cup', country: 'Testland', season: 2025 } });
    fetchMock.mockResolvedValueOnce(
      json(page([met(800, '2025-03-01T15:00:00Z', 0, 2), met(801, '2025-10-04T15:00:00Z', 1, 1), met(802, '2026-12-30T15:00:00Z', 0, 0, 'NS')])),
    );
    expect(await sync.syncHeadToHead()).toEqual({ matches: 1 });
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/fixtures\/headtohead\?h2h=1-2&last=10$/);
    // Not asked again the same day.
    fetchMock.mockClear();
    expect(await sync.syncHeadToHead()).toEqual({ matches: 0 });
    expect(fetchMock).not.toHaveBeenCalled();

    const [ev] = await handle.db.select().from(events).where(eq(events.externalId, '1001'));
    const info = (await app.inject({ method: 'GET', url: `/api/v1/matches/${ev!.id}` })).json().info;
    // Finished meetings only, newest first.
    expect(info.headToHead).toEqual([
      { date: '2025-10-04T15:00:00.000Z', home: 'Northside FC', away: 'Southside United', homeGoals: 1, awayGoals: 1, league: 'Test Cup' },
      { date: '2025-03-01T15:00:00.000Z', home: 'Northside FC', away: 'Southside United', homeGoals: 0, awayGoals: 2, league: 'Test Cup' },
    ]);
    expect(info.form.home).toEqual([{ date: new Date(lastWeek).toISOString(), opponent: 'Southside United', venue: 'H', goalsFor: 3, goalsAgainst: 1, result: 'W' }]);
    expect(info.form.away).toEqual([{ date: new Date(lastWeek).toISOString(), opponent: 'Northside FC', venue: 'A', goalsFor: 1, goalsAgainst: 3, result: 'L' }]);
  });

  it('matches with no prices at all are fetched first, and asked again every 3 hours until they have odds', async () => {
    const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(page([fixture({ id: 1001, date: at(2) }), fixture({ id: 1002, date: at(5) })])));
    await sync.syncFixtures();
    // The by-date page prices only match 1001 (thinly); 1002 has nothing.
    const thin = { fixture: { id: 1001 }, bookmakers: [{ id: 8, name: 'Bet365', bets: [oddsItem().bookmakers[0]!.bets[0]!] }] };
    fetchMock.mockClear();
    fetchMock.mockImplementation(async (url: string) => (String(url).includes('date=') ? json(page([thin])) : json(page([]))));
    await sync.syncOddsNear();
    const perMatch = () => fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('fixture='));
    expect(perMatch()).toEqual([expect.stringMatching(/fixture=1002$/), expect.stringMatching(/fixture=1001$/)]); // empty one first
    // Not again within 3 hours…
    fetchMock.mockClear();
    await sync.syncOddsNear();
    expect(perMatch()).toEqual([]);
    // …but 4 hours later both are asked again, including 1002 that had no odds at API-Football yet.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 4 * 3_600_000 });
    try {
      fetchMock.mockClear();
      await sync.syncOddsNear();
      expect(perMatch()).toEqual([expect.stringMatching(/fixture=1002$/), expect.stringMatching(/fixture=1001$/)]);
    } finally {
      vi.useRealTimers();
    }
    const st = await sync.status();
    const days = st.catalogueByDay!;
    expect(days.reduce((n, d) => n + d.matches, 0)).toBe(2);
    expect(days.reduce((n, d) => n + d.withOdds, 0)).toBe(1);
  });

  it('the 48-hour odds run fills the next 48 hours first; the later run fills days 2-7', async () => {
    const week = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, API_FOOTBALL_KEY: 'k', SYNC_OPERATING_HOURS: '00-24' });
    const s7 = new SportsSyncService(handle, week, new ApiFootballClient({ key: 'k', baseUrl: 'https://x.test' }, fetchMock), app.get(BettingService));
    const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(page([fixture({ id: 1001, date: at(10) }), fixture({ id: 1002, date: at(4 * 24) })])));
    for (let i = 0; i < 7; i++) fetchMock.mockResolvedValueOnce(json(page([]))); // the other fixture days
    await s7.syncFixtures();
    fetchMock.mockClear();
    fetchMock.mockImplementation(async () => json(page([])));
    const perMatch = () => fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('fixture='));
    await s7.syncOddsNear();
    expect(perMatch()).toEqual([expect.stringMatching(/fixture=1001$/)]); // tonight's match only
    fetchMock.mockClear();
    await s7.syncOddsFar();
    expect(perMatch()).toEqual([expect.stringMatching(/fixture=1002$/)]); // day 4
  });

  it('diagnose: a few real requests compared with the site, in plain findings', async () => {
    const soon = new Date(Date.now() + 3 * 3_600_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(page([fixture({ id: 1001, date: soon }), fixture({ id: 1002, date: soon })])));
    await sync.syncFixtures();
    await handle.sql`delete from events where external_id = '1002'`; // one of today's matches not stored yet
    fetchMock.mockClear();
    fetchMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes('/status')) return json({ errors: [], response: { subscription: { plan: 'Mega', active: true, end: '2027-01-01T00:00:00+00:00' }, requests: { current: 12_000, limit_day: 75_000 } } });
      if (u.includes('/fixtures?date=')) return json(page([fixture({ id: 1001, date: soon }), fixture({ id: 1002, date: soon })]));
      if (u.includes('/odds?date=')) return json(page([oddsItem(1001)], 3));
      if (u.includes('/odds?fixture=')) return json(page([]));
      return json(page([]));
    });
    const r = await sync.diagnose();
    const text = r.findings.map((f) => f.text).join('\n');
    expect(text).toContain('Subscription Mega is active until 2027-01-01');
    expect(text).toContain('12,000 of 75,000 used');
    expect(text).toContain('API-Football has 2 matches today');
    expect(text).toContain('The site has stored 1 of them');
    expect(text).toContain('odds for about 30 matches today');
    expect(text).toContain('API-Football has none for it either'); // 1001 has no prices on the site and none at the API
    expect(r.samples[0]).toMatchObject({ bookmakers: 1, marketsWeMake: 4 });
    expect(r.requests).toBe(4);
  });

  it('a red card in the live feed starts the red-card lock; the same feed again does not restart it', async () => {
    fetchMock.mockResolvedValueOnce(json(page([fixture({ status: '1H', goals: [0, 0] })])));
    await sync.syncFixtures();
    const withRed: AfFixture = { ...fixture({ status: '1H', goals: [0, 0] }), events: [{ time: { elapsed: 30 }, team: { id: 2 }, player: { name: 'C. Defender' }, type: 'Card', detail: 'Red Card' }], statistics: [] };
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(json(page([withRed])));
    await sync.syncLiveDetails();
    const [a] = await handle.db.select({ redCards: events.redCards, redCardAt: events.redCardAt }).from(events);
    expect(a!.redCards).toBe(1);
    expect(a!.redCardAt).not.toBeNull();
    fetchMock.mockResolvedValueOnce(json(page([withRed])));
    await sync.syncLiveDetails();
    const [b] = await handle.db.select({ redCardAt: events.redCardAt }).from(events);
    expect(b!.redCardAt!.getTime()).toBe(a!.redCardAt!.getTime());
  });

  it('quiet periods: no live requests when no match is on or about to start', async () => {
    fetchMock.mockResolvedValueOnce(json(page([fixture()]))); // kicks off tomorrow
    await sync.syncFixtures();
    fetchMock.mockClear();
    expect(await sync.syncLiveScores()).toEqual({ quiet: true });
    expect(await sync.syncLiveOdds()).toEqual({ quiet: true });
    expect(await sync.syncLiveDetails()).toEqual({ quiet: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('no API requests outside the fetching hours (midnight to 02:00 Zimbabwe time)', async () => {
    const night = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, API_FOOTBALL_KEY: 'k', SYNC_OPERATING_HOURS: '02-24' });
    const s = new SportsSyncService(handle, night, new ApiFootballClient({ key: 'k', baseUrl: 'https://x.test' }, fetchMock), app.get(BettingService));
    expect(s.operating(new Date('2026-12-01T23:00:00Z'))).toBe(false); // 01:00 CAT
    expect(s.operating(new Date('2026-12-01T08:00:00Z'))).toBe(true); // 10:00 CAT
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T23:00:00Z') });
    try {
      expect(await s.syncFixtures()).toMatchObject({ skipped: expect.stringContaining('outside fetching hours') });
    } finally {
      vi.useRealTimers();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('live events and statistics: 20 live matches per request, shown on the match page', async () => {
    fetchMock.mockResolvedValueOnce(json(page([fixture({ status: '1H', goals: [1, 0] })])));
    await sync.syncFixtures();
    const detailed: AfFixture = {
      ...fixture({ status: '1H', goals: [1, 0] }),
      events: [
        { time: { elapsed: 23 }, team: { id: 1 }, player: { name: 'A. Striker' }, assist: { name: 'B. Winger' }, type: 'Goal', detail: 'Normal Goal' },
        { time: { elapsed: 31 }, team: { id: 2 }, player: { name: 'C. Defender' }, type: 'Card', detail: 'Yellow Card' },
        { time: { elapsed: 45, extra: 2 }, team: { id: 2 }, player: { name: 'D. Sub' }, assist: { name: 'E. Starter' }, type: 'subst', detail: 'Substitution 1' },
      ],
      statistics: [
        { team: { id: 1 }, statistics: [{ type: 'Ball Possession', value: '58%' }, { type: 'Total Shots', value: 7 }, { type: 'Passes %', value: '80%' }] },
        { team: { id: 2 }, statistics: [{ type: 'Ball Possession', value: '42%' }, { type: 'Total Shots', value: null }] },
      ],
    };
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(json(page([detailed])));
    expect(await sync.syncLiveDetails()).toEqual({ matches: 1 });
    expect(String(fetchMock.mock.calls[0]![0])).toContain('ids=1001');
    const [ev] = await handle.db.select().from(events);
    const info = (await app.inject({ method: 'GET', url: `/api/v1/matches/${ev!.id}` })).json().info;
    expect(info.events).toEqual([
      { minute: 23, side: 'home', type: 'goal', player: 'A. Striker', assist: 'B. Winger' },
      { minute: 31, side: 'away', type: 'yellow', player: 'C. Defender' },
      { minute: 45, extra: 2, side: 'away', type: 'sub', player: 'D. Sub', assist: 'E. Starter' },
    ]);
    expect(info.stats).toEqual([
      { type: 'Ball Possession', home: '58%', away: '42%' },
      { type: 'Total Shots', home: '7', away: '–' }, // not sent by the feed: unknown, not 0
    ]);
  });

  it('league tables hourly and team information daily, for leagues with matches this week', async () => {
    fetchMock.mockResolvedValueOnce(json(page([fixture()])));
    await sync.syncFixtures();
    const row = (rank: number, id: number, name: string, points: number) => ({
      rank, team: { id, name, logo: null }, points, goalsDiff: 10 - rank, group: 'Test Premier League', form: 'WWDLW',
      all: { played: 10, win: 6, draw: 2, lose: 2, goals: { for: 20, against: 10 } },
    });
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(json(page([{ league: { id: 39, season: 2026, standings: [[row(1, 1, 'Northside FC', 25), row(2, 7, 'Other Town', 22), row(3, 2, 'Southside United', 20)]] } }])));
    expect(await sync.syncStandings()).toEqual({ tables: 1 });
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/standings\?league=39&season=2026$/);
    expect(await sync.syncStandings()).toEqual({ tables: 0 }); // fetched less than an hour ago: no request
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(json(page([
      { team: { id: 1, name: 'Northside FC', country: 'Testland', founded: 1901 }, venue: { name: 'North Park', city: 'Northtown' } },
      { team: { id: 2, name: 'Southside United', country: 'Testland', founded: 1920 }, venue: { name: 'South Ground', city: 'Southtown' } },
    ])));
    expect(await sync.syncTeams()).toEqual({ leagues: 1, updated: 2 });
    expect(await sync.syncTeams()).toEqual({ leagues: 0, updated: 0 }); // once a day
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [ev] = await handle.db.select().from(events);
    const info = (await app.inject({ method: 'GET', url: `/api/v1/matches/${ev!.id}` })).json().info;
    expect(info.venue).toBe('North Park, Northtown');
    expect(info.teamIds).toEqual(['1', '2']);
    expect(info.table.rows.map((r: { team: string; points: number }) => [r.team, r.points])).toEqual([['Northside FC', 25], ['Other Town', 22], ['Southside United', 20]]);
    expect(info.table.rows[0]).toMatchObject({ played: 10, won: 6, drawn: 2, lost: 2, gf: 20, ga: 10, gd: 9, form: 'WWDLW' });
  });

  it('the admin dashboard shows usage per endpoint, frequency, reserve and errors', async () => {
    fetchMock.mockResolvedValueOnce(json(page([fixture()]), '60000'));
    await sync.syncFixtures();
    fetchMock.mockResolvedValueOnce(new Response('down', { status: 500 }));
    await expect(sync.syncOddsNear()).rejects.toThrow(/500/);
    const st = await sync.status();
    expect(st).toMatchObject({ dailyLimit: 75_000, reserve: 0, usedToday: 2, remainingToday: 60_000, operatingHours: '00:00–midnight' });
    expect(st.jobs.find((j) => j.job === 'fixtures')).toMatchObject({ endpoint: '/fixtures?date=', every: 'every 15 min', usedToday: 1, failedToday: 0 });
    expect(st.jobs.find((j) => j.job === 'odds_near')).toMatchObject({ every: 'every 3 h', usedToday: 1, failedToday: 1 });
    expect(st.jobs.find((j) => j.job === 'live_odds')).toMatchObject({ every: 'every 30 s (only while matches are live)' });
    expect(st.errors[0]).toMatchObject({ job: 'odds_near', error: expect.stringContaining('500') });
  });

  it('records failed runs', async () => {
    fetchMock.mockResolvedValueOnce(new Response('down', { status: 500 }));
    await expect(sync.syncFixtures()).rejects.toThrow(/500/);
    const [run] = await handle.db.select().from(syncRuns);
    expect(run).toMatchObject({ ok: false, job: 'fixtures' });
  });

  it('does nothing without an API key', async () => {
    const s = new SportsSyncService(handle, config, null, app.get(BettingService));
    expect(await s.syncFixtures()).toEqual({ skipped: 'API_FOOTBALL_KEY is not set' });
  });
});

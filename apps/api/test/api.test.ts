import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { competitions, createDb, eq, runMigrations, events, markets, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { catDayStart } from '../src/sports/sports.service';

/**
 * Integration tests against a real PostgreSQL database (TEST_DATABASE_URL).
 * The data inserted here exists only in the test database.
 */
const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';

let app: NestFastifyApplication;
let handle: DbHandle;

async function resetDb() {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, selections, markets, events, teams, competitions, sports restart identity cascade`;
}

async function insertMatch(opts: {
  sportId: number;
  startsAt: Date;
  status?: 'scheduled' | 'live' | 'finished';
  featured?: boolean;
  extraMarkets?: number;
}) {
  const [comp] = await handle.db
    .insert(competitions)
    .values({ sportId: opts.sportId, name: 'Test League', countryCode: 'TS', countryName: 'Testland' })
    .returning();
  const [h, a] = await handle.db
    .insert(teams)
    .values([
      { sportId: opts.sportId, name: 'Home Test FC' },
      { sportId: opts.sportId, name: 'Away Test FC' },
    ])
    .returning();
  const [ev] = await handle.db
    .insert(events)
    .values({
      sportId: opts.sportId,
      competitionId: comp!.id,
      homeTeamId: h!.id,
      awayTeamId: a!.id,
      startsAt: opts.startsAt,
      status: opts.status ?? 'scheduled',
      featured: opts.featured ?? false,
    })
    .returning();
  const [main] = await handle.db
    .insert(markets)
    .values({ eventId: ev!.id, key: '1x2', name: 'Match result', isMain: true })
    .returning();
  await handle.db.insert(selections).values([
    { marketId: main!.id, label: '1', name: 'Home', odds: '2.300', sortOrder: 0 },
    { marketId: main!.id, label: 'X', name: 'Draw', odds: '3.400', sortOrder: 1 },
    { marketId: main!.id, label: '2', name: 'Away', odds: '2.900', sortOrder: 2 },
  ]);
  for (let i = 0; i < (opts.extraMarkets ?? 0); i++) {
    // Markets only count when they have prices players can bet on.
    const [xm] = await handle.db.insert(markets).values({ eventId: ev!.id, key: `extra_${i}`, name: `Extra ${i}` }).returning();
    await handle.db.insert(selections).values([
      { marketId: xm!.id, label: 'A', name: 'A', odds: '1.900' },
      { marketId: xm!.id, label: 'B', name: 'B', odds: '1.900' },
    ]);
  }
  return ev!;
}

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 2 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '1000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(resetDb);

describe('GET /api/health', () => {
  it('reports the database as up', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('sends security headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('GET /api/v1/sports', () => {
  it('lists active sports in order with open-event counts', async () => {
    const [football] = await handle.db
      .insert(sports)
      .values([
        { slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 },
        { slug: 'tennis', name: 'Tennis', icon: 'tennis', sortOrder: 2 },
        { slug: 'hidden', name: 'Hidden', icon: 'x', sortOrder: 0, active: false },
      ])
      .returning();
    await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 3_600_000) });
    await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() - 86_400_000), status: 'finished' });

    const res = await app.inject({ method: 'GET', url: '/api/v1/sports' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.map((s: { slug: string }) => s.slug)).toEqual(['football', 'tennis']);
    expect(body.data[0]).toMatchObject({ eventCount: 1, liveCount: 0, soonCount: 1 }); // kicks off within 3 hours
    expect(body.data[1]).toMatchObject({ eventCount: 0, liveCount: 0, soonCount: 0 });
  });
});

describe('GET /api/v1/matches', () => {
  it('returns an empty list when no fixtures exist', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/matches' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: [] });
  });

  it('returns matches with the main market, numeric odds and extra market count', async () => {
    const [football] = await handle.db
      .insert(sports)
      .values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 })
      .returning();
    await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 7_200_000), featured: true, extraMarkets: 3 });

    const res = await app.inject({ method: 'GET', url: '/api/v1/matches?featured=true' });
    expect(res.statusCode).toBe(200);
    const [m] = res.json().data;
    expect(m.home.name).toBe('Home Test FC');
    expect(m.mainMarket.selections.map((s: { label: string; odds: number }) => [s.label, s.odds])).toEqual([
      ['1', 2.3],
      ['X', 3.4],
      ['2', 2.9],
    ]);
    expect(m.extraMarkets).toBe(3);
  });

  it('puts live matches first and filters by status', async () => {
    const [football] = await handle.db
      .insert(sports)
      .values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 })
      .returning();
    const upcoming = await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 3_600_000) });
    const live = await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() - 1_800_000), status: 'live' });

    const all = (await app.inject({ method: 'GET', url: '/api/v1/matches' })).json().data;
    expect(all.map((m: { id: number }) => m.id)).toEqual([live.id, upcoming.id]);

    const liveOnly = (await app.inject({ method: 'GET', url: '/api/v1/matches?status=live' })).json().data;
    expect(liveOnly.map((m: { id: number }) => m.id)).toEqual([live.id]);

    const upcomingOnly = (await app.inject({ method: 'GET', url: '/api/v1/matches?status=upcoming' })).json().data;
    expect(upcomingOnly.map((m: { id: number }) => m.id)).toEqual([upcoming.id]);
  });

  it('live: top events (top leagues and featured matches) come first', async () => {
    const [football] = await handle.db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 }).returning();
    const ago = (min: number) => new Date(Date.now() - min * 60_000);
    const plain = await insertMatch({ sportId: football!.id, startsAt: ago(80), status: 'live' });
    const featured = await insertMatch({ sportId: football!.id, startsAt: ago(30), status: 'live', featured: true });
    const top = await insertMatch({ sportId: football!.id, startsAt: ago(20), status: 'live' });
    await handle.db.update(competitions).set({ top: true, topOrder: 1 }).where(eq(competitions.id, top.competitionId));
    const ids = (await app.inject({ method: 'GET', url: '/api/v1/matches?status=live' })).json().data.map((m: { id: number }) => m.id);
    expect(ids).toEqual([top.id, featured.id, plain.id]);
  });

  it('filters by kick-off day (Zimbabwe time) and sorts by league on request', async () => {
    const [football] = await handle.db
      .insert(sports)
      .values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 })
      .returning();
    const noon = (d: number) => new Date(catDayStart(d).getTime() + 12 * 3_600_000);
    const tomorrow = await insertMatch({ sportId: football!.id, startsAt: noon(1) });
    const inThreeDays = await insertMatch({ sportId: football!.id, startsAt: noon(3) });

    const ids = async (url: string) => (await app.inject({ method: 'GET', url })).json().data.map((m: { id: number }) => m.id);
    expect(await ids('/api/v1/matches?status=upcoming&day=1')).toEqual([tomorrow.id]);
    expect(await ids('/api/v1/matches?status=upcoming&day=3')).toEqual([inThreeDays.id]);
    expect(await ids('/api/v1/matches?status=upcoming&day=2')).toEqual([]);
    expect(await ids('/api/v1/matches?status=upcoming&sort=league')).toEqual(expect.arrayContaining([tomorrow.id, inThreeDays.id]));
    expect((await app.inject({ method: 'GET', url: '/api/v1/matches?day=7' })).statusCode).toBe(400);
  });

  it('searches by team, league or country name', async () => {
    const [football] = await handle.db
      .insert(sports)
      .values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 })
      .returning();
    const m = await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 3_600_000) });
    const ids = async (q: string) => (await app.inject({ method: 'GET', url: `/api/v1/matches?q=${encodeURIComponent(q)}` })).json().data.map((x: { id: number }) => x.id);
    expect(await ids('home test')).toEqual([m.id]);
    expect(await ids('TESTLAND')).toEqual([m.id]);
    expect(await ids('test league')).toEqual([m.id]);
    expect(await ids('nobody fc')).toEqual([]);
    expect(await ids('%%')).toEqual([]); // wildcards are taken literally
    expect((await app.inject({ method: 'GET', url: '/api/v1/matches?q=x' })).statusCode).toBe(400);
  });

  it('the quick market buttons swap the match result for another market', async () => {
    const [football] = await handle.db
      .insert(sports)
      .values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 })
      .returning();
    const m = await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 3_600_000) });
    const [ou] = await handle.db.insert(markets).values({ eventId: m.id, key: 'over_under_2_5', name: 'Total goals 2.5' }).returning();
    await handle.db.insert(selections).values([
      { marketId: ou!.id, label: 'Over', name: 'Over 2.5', odds: '1.850', sortOrder: 0 },
      { marketId: ou!.id, label: 'Under', name: 'Under 2.5', odds: '1.950', sortOrder: 1 },
    ]);
    const get = async (market?: string) => (await app.inject({ method: 'GET', url: `/api/v1/matches${market ? `?market=${market}` : ''}` })).json().data[0];
    expect((await get()).mainMarket.key).toBe('1x2');
    const swapped = await get('over_under_2_5');
    expect(swapped.mainMarket.selections.map((s: { label: string; odds: number }) => [s.label, s.odds])).toEqual([['Over', 1.85], ['Under', 1.95]]);
    expect(swapped.extraMarkets).toBe(1); // the match result is now one of the others
    expect((await get('btts')).mainMarket).toBeNull(); // not offered: no prices, never made up
    expect((await app.inject({ method: 'GET', url: '/api/v1/matches?market=corners' })).statusCode).toBe(400);
  });

  it('lists the next 7 days of matches, only with odds (a match without prices is never shown)', async () => {
    const [football] = await handle.db
      .insert(sports)
      .values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 })
      .returning();
    const priced = await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 5 * 3_600_000) });
    const waiting = await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 3_600_000) });
    await handle.db.delete(markets).where(eq(markets.eventId, waiting.id)); // no odds yet
    const tooFar = await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 10 * 86_400_000) });
    await handle.db.delete(markets).where(eq(markets.eventId, tooFar.id));

    const list = (await app.inject({ method: 'GET', url: '/api/v1/matches?status=upcoming' })).json().data;
    expect(list.map((m: { id: number }) => m.id)).toEqual([priced.id]); // no odds yet: not shown; too far: not shown
    expect((await app.inject({ method: 'GET', url: '/api/v1/sports' })).json().data[0].eventCount).toBe(1);
    // Its odds arrive: it appears.
    const [mk] = await handle.db.insert(markets).values({ eventId: waiting.id, key: '1x2', name: 'Match result', isMain: true }).returning();
    await handle.db.insert(selections).values([
      { marketId: mk!.id, label: '1', name: 'Home', odds: '2.000' },
      { marketId: mk!.id, label: 'X', name: 'Draw', odds: '3.000' },
      { marketId: mk!.id, label: '2', name: 'Away', odds: '4.000' },
    ]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/matches?status=upcoming' })).json().data.map((m: { id: number }) => m.id)).toEqual([waiting.id, priced.id]);
    // "Show more": the next page.
    const next = (await app.inject({ method: 'GET', url: '/api/v1/matches?status=upcoming&limit=1&offset=1' })).json().data;
    expect(next.map((m: { id: number }) => m.id)).toEqual([priced.id]);
  });

  it('shows the matches of several ticked leagues at once', async () => {
    const [football] = await handle.db
      .insert(sports)
      .values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 })
      .returning();
    const a = await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 3_600_000) });
    const b = await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 7_200_000) });
    await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 9_000_000) });
    const ids = async (url: string) => (await app.inject({ method: 'GET', url })).json().data.map((m: { id: number }) => m.id);
    expect(await ids(`/api/v1/matches?competitions=${a.competitionId},${b.competitionId}`)).toEqual([a.id, b.id]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/matches?competitions=1,abc' })).statusCode).toBe(400);
  });

  it('a Zimbabwe day starts at 22:00 UTC the evening before', () => {
    // 23:30 UTC on 3 Dec is already 01:30 on 4 Dec in Harare.
    const now = Date.parse('2026-12-03T23:30:00Z');
    expect(catDayStart(0, now).toISOString()).toBe('2026-12-03T22:00:00.000Z');
    expect(catDayStart(1, now).toISOString()).toBe('2026-12-04T22:00:00.000Z');
  });

  it('rejects invalid query parameters with 400', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/matches?limit=5000' });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('Invalid request');
  });
});

describe('GET /api/v1/competitions', () => {
  it('lists only competitions that have open events', async () => {
    const [football] = await handle.db
      .insert(sports)
      .values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 })
      .returning();
    await insertMatch({ sportId: football!.id, startsAt: new Date(Date.now() + 3_600_000) });
    await handle.db.insert(competitions).values({ sportId: football!.id, name: 'Empty Cup' });

    const res = await app.inject({ method: 'GET', url: '/api/v1/competitions?sport=football' });
    expect(res.json().data).toEqual([
      expect.objectContaining({ name: 'Test League', countryName: 'Testland', eventCount: 1, sportSlug: 'football' }),
    ]);
  });
});

import { createHash, createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { expectedGoals, simulateZoomMatch, zoomPickWins } from '@betpro/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { WalletService } from '../src/wallet/wallet.service';
import { ZoomService } from '../src/zoom/zoom.service';
import { BonusService } from '../src/wallet/bonus.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let zoom: ZoomService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const rid = () => `req-${Date.now()}-${++seq}`;
async function player(phone: string) {
  const token = (await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Zoom Player' } })).json().token as string;
  return { token, id: (await req('GET', '/api/v1/me', { token })).json().id as number };
}
const deposit = (userId: number, usd: number) => req('POST', `/api/admin/players/${userId}/wallet`, { token: adminToken, body: { type: 'deposit', amountUsd: usd, note: 'cash', requestId: rid() } });
/** Moves a round in time: `startedSecondsAgo` > its duration = finished. */
const shiftRound = (roundId: number, startedSecondsAgo: number, durationSeconds = 1800) =>
  handle.sql`update zoom_rounds set kickoff_at = now() - make_interval(secs => ${startedSecondsAgo}), ends_at = now() - make_interval(secs => ${startedSecondsAgo - durationSeconds}) where id = ${roundId}`;

/** The seed → random numbers recipe players can use to check a result. */
function rngFromSeed(seed: string) {
  let counter = 0;
  let buf = Buffer.alloc(0);
  let pos = 0;
  return () => {
    if (pos + 4 > buf.length) {
      buf = createHmac('sha256', Buffer.from(seed, 'hex')).update(`zoom:${counter++}`).digest();
      pos = 0;
    }
    const v = buf.readUInt32BE(pos);
    pos += 4;
    return v / 2 ** 32;
  };
}

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  zoom = app.get(ZoomService);
  wallet = app.get(WalletService);
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`truncate zoom_bet_legs, zoom_bets, zoom_matches, zoom_rounds, zoom_teams, zoom_leagues, app_settings, agent_commissions, ledger_entries, ledger_transactions, wallet_accounts, notifications, user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
  // Settings are cached in memory: start every test from the defaults.
  zoom.resetCaches();
});

describe('Zoom Football scheduling', () => {
  it('creates the five leagues of 20 teams and keeps the next rounds scheduled, leagues taking turns', async () => {
    const r = await zoom.tick();
    expect(r.scheduled).toBe(12); // 6 for Zoom Football + 6 for Virtual Soccer
    const leagues = await handle.sql`select l.name, count(t.id)::int as teams from zoom_leagues l join zoom_teams t on t.league_id = l.id group by l.id order by l.sort`;
    expect(leagues.map((l) => l.name)).toEqual(['English Premier League', 'Spanish La Liga', 'Italian Serie A', 'German Bundesliga', 'French Ligue 1']);
    expect(leagues.every((l) => l.teams === 20)).toBe(true);
    const rounds = await handle.sql`select r.id, r.league_id, r.round, r.kickoff_at, r.ends_at, (select count(*)::int from zoom_matches m where m.round_id = r.id) as matches from zoom_rounds r where product = 'zoom' order by kickoff_at`;
    expect(rounds.map((x) => x.league_id)).toEqual([1, 2, 3, 4, 5, 1]);
    expect(rounds.map((x) => x.round)).toEqual([1, 1, 1, 1, 1, 2]);
    expect(rounds.every((x) => x.matches === 10)).toBe(true);
    // Back to back: 30 minutes of play, then a 1 minute break.
    for (let i = 1; i < rounds.length; i++) expect(new Date(rounds[i]!.kickoff_at).getTime() - new Date(rounds[i - 1]!.ends_at).getTime()).toBe(60_000);
    expect(new Date(rounds[0]!.ends_at).getTime() - new Date(rounds[0]!.kickoff_at).getTime()).toBe(1_800_000); // 30 minutes: two 15-minute halves
    expect((await zoom.tick()).scheduled).toBe(0); // already enough ahead
  });

  it('a full season: 38 rounds, every team plays 38, then a new season starts; the table adds up', async () => {
    // One league only, everything scheduled at once.
    await zoom.ensureLeagues();
    await handle.sql`update zoom_leagues set active = false where slug <> 'premier-league'`;
    await zoom.saveConfig({ roundsAhead: 40 }, 1);
    await zoom.saveConfig({ enabled: false }, 1, 'virtual');
    await zoom.tick();
    const rows = await handle.sql`select season, round from zoom_rounds where product = 'zoom' order by kickoff_at`;
    expect(rows).toHaveLength(40);
    expect(rows[37]).toMatchObject({ season: 1, round: 38 });
    expect(rows[38]).toMatchObject({ season: 2, round: 1 });
    const games = await handle.sql`
      select t.id, count(m.id)::int as n from zoom_teams t join zoom_matches m on (m.home_team_id = t.id or m.away_team_id = t.id)
      join zoom_rounds r on r.id = m.round_id where r.season = 1 group by t.id`;
    expect(games).toHaveLength(20);
    expect(games.every((g) => g.n === 38)).toBe(true);
    // Play the whole season.
    await handle.sql`update zoom_rounds set kickoff_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '3 minutes' where season = 1`;
    const lg = (await req('GET', '/api/v1/zoom/leagues/premier-league')).json();
    expect(lg.season).toBe(1);
    expect(lg.table).toHaveLength(20);
    expect(lg.table.every((t: { played: number }) => t.played === 38)).toBe(true);
    const sum = (k: string) => lg.table.reduce((a: number, t: Record<string, number>) => a + t[k]!, 0);
    expect(sum('goalsFor')).toBe(sum('goalsAgainst'));
    expect(sum('won')).toBe(sum('lost'));
    expect(sum('points')).toBe(3 * sum('won') + sum('drawn'));
    expect(lg.table[0].position).toBe(1);
    for (let i = 1; i < 20; i++) expect(lg.table[i - 1].points).toBeGreaterThanOrEqual(lg.table[i].points);
  });
});

describe('results are fixed and hidden', () => {
  it('nothing about the result leaves the server before kick-off; only past minutes while live; everything after', async () => {
    await zoom.tick();
    const o = (await req('GET', '/api/v1/zoom')).json();
    const m = o.upcoming[0].matches[0];
    expect(o.upcoming[0].bettingOpen).toBe(true);
    expect(m).toMatchObject({ status: 'upcoming', score: null, events: [], seed: null, halfTime: null });
    expect(m.seedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(m.odds['1x2']).toEqual({ '1': expect.any(Number), X: expect.any(Number), '2': expect.any(Number) });
    const full = (await req('GET', `/api/v1/zoom/matches/${m.id}`)).json();
    expect(Object.keys(full.odds).length).toBeGreaterThan(15);
    expect(JSON.stringify(full)).not.toMatch(/homeGoals|"seed":"[0-9a-f]/);

    // Halfway through (15 of 30 minutes): only events up to minute 45.
    await shiftRound(o.upcoming[0].id, 900);
    zoom.resetCaches();
    const live = (await req('GET', `/api/v1/zoom/matches/${m.id}`)).json();
    expect(live.status).toBe('live');
    expect(live.minute).toBe(45);
    expect(live.events.every((e: { minute: number }) => e.minute <= 45)).toBe(true);
    expect(live.seed).toBeNull();

    // After full time: the seed is revealed, it matches the hash shown before, and replaying it gives the same match.
    await shiftRound(o.upcoming[0].id, 2000);
    const done = (await req('GET', `/api/v1/zoom/matches/${m.id}`)).json();
    expect(done.status).toBe('finished');
    expect(createHash('sha256').update(done.seed).digest('hex')).toBe(m.seedHash);
    const [row] = await handle.sql`select home_rating, away_rating from zoom_matches where id = ${m.id}`;
    const xg = expectedGoals(row!.home_rating, row!.away_rating);
    const replay = simulateZoomMatch(xg.home, xg.away, rngFromSeed(done.seed));
    expect(done.score).toEqual({ home: replay.homeGoals, away: replay.awayGoals });
    expect(done.events).toEqual(replay.events);
  });

  it('the database refuses any change to, or removal of, a scheduled match', async () => {
    await zoom.tick();
    await expect(handle.sql`update zoom_matches set home_goals = 9 where id = 1`).rejects.toThrow(/cannot be changed/);
    await expect(handle.sql`update zoom_matches set odds = '{}'::jsonb where id = 1`).rejects.toThrow(/cannot be changed/);
    await expect(handle.sql`delete from zoom_matches where id = 1`).rejects.toThrow(/cannot be changed/);
  });

  it('staff do not see results before full time either', async () => {
    await zoom.tick();
    const up = (await req('GET', '/api/admin/zoom/rounds?status=upcoming', { token: adminToken })).json();
    expect(up.data.every((r: { league: { name: string } }) => r.league.name)).toBe(true);
    expect(up.data).toHaveLength(6);
    expect(up.data[0].matches[0]).toMatchObject({ score: null, events: [], seed: null });
  });
});

describe('betting', () => {
  it('places a bet from the wallet, refuses closed or bad picks, settles at full time and pays winners', async () => {
    await zoom.tick();
    const p = await player('+263771300001');
    await deposit(p.id, 50);
    const o = (await req('GET', '/api/v1/zoom')).json();
    const [m1, m2] = o.upcoming[0].matches;
    const body = { legs: [{ matchId: m1.id, market: '1x2', pick: '1' }, { matchId: m2.id, market: 'ou2.5', pick: 'over' }], stakeCents: 200, clientRequestId: rid() };
    const placed = await req('POST', '/api/v1/zoom/bets', { token: p.token, body });
    expect(placed.statusCode).toBe(201);
    const bet = placed.json();
    expect(bet).toMatchObject({ status: 'open', stakeCents: 200 });
    expect(bet.legs).toHaveLength(2);
    expect(bet.totalOdds).toBeCloseTo((m1.odds['1x2']['1'] / 1000) * (m2.odds['ou2.5'].over / 1000), 2);
    expect(await wallet.balanceCents(p.id)).toBe(4800);
    // A double tap places nothing more.
    expect((await req('POST', '/api/v1/zoom/bets', { token: p.token, body })).json().id).toBe(bet.id);
    expect(await wallet.balanceCents(p.id)).toBe(4800);
    // Refused: unknown pick, two picks on one match, too big a stake for the balance.
    expect((await req('POST', '/api/v1/zoom/bets', { token: p.token, body: { ...body, clientRequestId: rid(), legs: [{ matchId: m1.id, market: '1x2', pick: '7' }] } })).json().reason).toBe('bad_pick');
    expect((await req('POST', '/api/v1/zoom/bets', { token: p.token, body: { ...body, clientRequestId: rid(), legs: [body.legs[0], { matchId: m1.id, market: 'btts', pick: 'yes' }] } })).json().reason).toBe('same_match');
    expect((await req('POST', '/api/v1/zoom/bets', { token: p.token, body: { ...body, clientRequestId: rid(), stakeCents: 999_00 } })).statusCode).toBe(400);
    // Betting closes 5 s before kick-off.
    await handle.sql`update zoom_rounds set kickoff_at = now() + interval '3 seconds', ends_at = now() + interval '183 seconds' where id = ${o.upcoming[0].id}`;
    expect((await req('POST', '/api/v1/zoom/bets', { token: p.token, body: { ...body, clientRequestId: rid() } })).json().reason).toBe('betting_closed');

    // Full time: settled from the locked result.
    await shiftRound(o.upcoming[0].id, 3000);
    const s = await zoom.tick();
    expect(s.bets).toBe(1);
    const [r1] = await handle.sql`select home_goals, away_goals, ht_home, ht_away, first_goal from zoom_matches where id = ${m1.id}`;
    const [r2] = await handle.sql`select home_goals, away_goals, ht_home, ht_away, first_goal from zoom_matches where id = ${m2.id}`;
    const res = (r: Record<string, unknown>) => ({ homeGoals: r.home_goals as number, awayGoals: r.away_goals as number, htHome: r.ht_home as number, htAway: r.ht_away as number, firstGoal: r.first_goal as 'home' });
    const shouldWin = zoomPickWins('1x2', '1', res(r1!)) && zoomPickWins('ou2.5', 'over', res(r2!));
    const mine = (await req('GET', '/api/v1/zoom/bets', { token: p.token })).json().data[0];
    expect(mine.status).toBe(shouldWin ? 'won' : 'lost');
    expect(mine.legs[0].score).toBe(`${r1!.home_goals}-${r1!.away_goals}`);
    expect(await wallet.balanceCents(p.id)).toBe(4800 + (shouldWin ? bet.potentialPayoutCents : 0));
    expect((await zoom.tick()).bets).toBe(0); // never twice
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('bonus money is used first: no Zoom bet with own money while the player has bonus money', async () => {
    await zoom.tick();
    const p = await player('+263771300009');
    await deposit(p.id, 20);
    await handle.db.transaction((tx) =>
      app.get(BonusService).credit(tx, { userId: p.id, amountCents: 300, source: 'Promotion: test', reference: `test:${rid()}`, expiresAt: new Date(Date.now() + 86_400_000) }),
    );
    const o = (await req('GET', '/api/v1/zoom')).json();
    const r = await req('POST', '/api/v1/zoom/bets', { token: p.token, body: { legs: [{ matchId: o.upcoming[0].matches[0].id, market: '1x2', pick: '1' }], stakeCents: 100, clientRequestId: rid() } });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ reason: 'bonus_first', bonusCents: 300 });
    expect(r.json().message).toBe('Use your bonus first: stake all of your $3.00 bonus on one sports ticket, then you can bet with your own money here.');
    expect(await wallet.balanceCents(p.id)).toBe(2000);
  });

  it('a winning bet is paid exactly stake × odds; the report adds up', async () => {
    await zoom.tick();
    const p = await player('+263771300002');
    await deposit(p.id, 20);
    const o = (await req('GET', '/api/v1/zoom')).json();
    const m = o.upcoming[0].matches[0];
    // Back every full-time result of one match: exactly one wins.
    for (const pick of ['1', 'X', '2']) {
      const r = await req('POST', '/api/v1/zoom/bets', { token: p.token, body: { legs: [{ matchId: m.id, market: '1x2', pick }], stakeCents: 100, clientRequestId: rid() } });
      expect(r.statusCode).toBe(201);
    }
    await shiftRound(o.upcoming[0].id, 3000);
    await zoom.tick();
    const bets = (await req('GET', '/api/v1/zoom/bets', { token: p.token })).json().data;
    const won = bets.filter((b: { status: string }) => b.status === 'won');
    expect(won).toHaveLength(1);
    expect(won[0].payoutCents).toBe(Math.floor((100 * won[0].totalOdds * 1000) / 1000));
    expect(await wallet.balanceCents(p.id)).toBe(2000 - 300 + won[0].payoutCents);
    const rep = (await req('GET', '/api/admin/zoom/report?period=today', { token: adminToken })).json();
    expect(rep).toMatchObject({ bets: 3, players: 1, won: 1, lost: 2, stakeCents: 300, paidCents: won[0].payoutCents, profitCents: 300 - won[0].payoutCents });
    expect(rep.byLeague).toEqual([expect.objectContaining({ league: 'English Premier League', bets: 3, stakeCents: 300 })]);
  });
});

describe('admin', () => {
  it('settings and team ratings apply to rounds scheduled from then on; scheduled matches keep theirs', async () => {
    await zoom.tick();
    const ov = (await req('GET', '/api/admin/zoom', { token: adminToken })).json();
    expect(ov.settings).toMatchObject({ enabled: true, matchSeconds: 1800, breakSeconds: 60, marginBp: 800 });
    expect(ov.leagues).toHaveLength(5);
    const team = ov.leagues[0].teams[0];
    const [before] = await handle.sql`select home_rating, away_rating from zoom_matches where home_team_id = ${team.id} or away_team_id = ${team.id} limit 1`;
    expect((await req('PATCH', `/api/admin/zoom/teams/${team.id}`, { token: adminToken, body: { rating: 95, name: 'Arsenal FC' } })).statusCode).toBe(200);
    const [after] = await handle.sql`select home_rating, away_rating from zoom_matches where home_team_id = ${team.id} or away_team_id = ${team.id} limit 1`;
    expect(after).toEqual(before);
    expect((await req('PUT', '/api/admin/zoom/settings', { token: adminToken, body: { matchSeconds: 120, breakSeconds: 30, enabled: false } })).json()).toMatchObject({ matchSeconds: 120, enabled: false });
    // Switched off: nothing new is scheduled.
    await handle.sql`update zoom_rounds set kickoff_at = now() - interval '1 hour', ends_at = now() - interval '57 minutes'`;
    await zoom.tick();
    expect((await handle.sql`select count(*)::int as n from zoom_rounds where product = 'zoom' and kickoff_at > now()`)[0]!.n).toBe(0);
    expect((await req('PUT', '/api/admin/zoom/settings', { token: adminToken, body: { matchSeconds: 5 } })).statusCode).toBe(400);
  });
});

describe('Virtual Soccer (same teams, its own competitions)', () => {
  it('has its own schedule, seasons and table; 1.5 minutes per half with the clock in halves', async () => {
    await zoom.tick();
    const v = (await req('GET', '/api/v1/virtual')).json();
    const z = (await req('GET', '/api/v1/zoom')).json();
    expect(v).toMatchObject({ product: 'virtual', name: 'Virtual Soccer' });
    expect(v.upcoming).toHaveLength(6);
    // Different rounds and matches from Zoom Football, on the same teams.
    const vIds = v.upcoming.flatMap((r: { matches: { id: number }[] }) => r.matches.map((m) => m.id));
    const zIds = z.upcoming.flatMap((r: { matches: { id: number }[] }) => r.matches.map((m) => m.id));
    expect(vIds.some((id: number) => zIds.includes(id))).toBe(false);
    const r0 = v.upcoming[0];
    expect(new Date(r0.endsAt).getTime() - new Date(r0.kickoffAt).getTime()).toBe(180_000);
    // 60 s in: first half, minute 30. 120 s in: second half, minute 60.
    await shiftRound(r0.id, 60, 180);
    zoom.resetCaches();
    let m = (await req('GET', `/api/v1/virtual/matches/${r0.matches[0].id}`)).json();
    expect(m.round).toMatchObject({ status: 'live', minute: 30, phase: 'first' });
    await shiftRound(r0.id, 120, 180);
    m = (await req('GET', `/api/v1/virtual/matches/${r0.matches[0].id}`)).json();
    expect(m.round).toMatchObject({ minute: 60, phase: 'second' });
    // A Virtual match is not found under Zoom Football, and the other way round.
    expect((await req('GET', `/api/v1/zoom/matches/${r0.matches[0].id}`)).statusCode).toBe(404);
    expect((await req('GET', `/api/v1/virtual/matches/${zIds[0]}`)).statusCode).toBe(404);
    // Its own table.
    const lg = (await req('GET', '/api/v1/virtual/leagues/premier-league')).json();
    expect(lg.table).toHaveLength(20);
  });

  it('a half-time pause shows "half time" between the halves', async () => {
    await zoom.saveConfig({ halftimeSeconds: 30 }, 1, 'virtual');
    await zoom.tick();
    const [r] = await handle.sql`select id, kickoff_at, ends_at, halftime_seconds from zoom_rounds where product = 'virtual' order by kickoff_at limit 1`;
    expect(r!.halftime_seconds).toBe(30);
    expect(new Date(r!.ends_at).getTime() - new Date(r!.kickoff_at).getTime()).toBe(210_000);
    await handle.sql`update zoom_rounds set kickoff_at = now() - interval '100 seconds', ends_at = now() + interval '110 seconds' where id = ${r!.id}`;
    zoom.resetCaches();
    const [mid] = await handle.sql`select id from zoom_matches where round_id = ${r!.id} limit 1`;
    const m = (await req('GET', `/api/v1/virtual/matches/${mid!.id}`)).json();
    expect(m.round).toMatchObject({ minute: 45, phase: 'halftime' });
  });

  it('bets are placed and listed per product; reports are separate', async () => {
    await zoom.tick();
    const p = await player('+263771300009');
    await deposit(p.id, 20);
    const v = (await req('GET', '/api/v1/virtual')).json();
    const z = (await req('GET', '/api/v1/zoom')).json();
    const vm = v.upcoming[0].matches[0];
    // A Virtual match can't go on a Zoom Football bet.
    expect((await req('POST', '/api/v1/zoom/bets', { token: p.token, body: { legs: [{ matchId: vm.id, market: '1x2', pick: '1' }], stakeCents: 100, clientRequestId: rid() } })).statusCode).toBe(404);
    expect((await req('POST', '/api/v1/virtual/bets', { token: p.token, body: { legs: [{ matchId: vm.id, market: 'btts', pick: 'yes' }], stakeCents: 100, clientRequestId: rid() } })).statusCode).toBe(201);
    expect((await req('POST', '/api/v1/zoom/bets', { token: p.token, body: { legs: [{ matchId: z.upcoming[0].matches[0].id, market: '1x2', pick: 'X' }], stakeCents: 150, clientRequestId: rid() } })).statusCode).toBe(201);
    expect((await req('GET', '/api/v1/virtual/bets', { token: p.token })).json().data.map((b: { stakeCents: number }) => b.stakeCents)).toEqual([100]);
    expect((await req('GET', '/api/v1/zoom/bets', { token: p.token })).json().data.map((b: { stakeCents: number }) => b.stakeCents)).toEqual([150]);
    expect((await req('GET', '/api/admin/virtual/report?period=today', { token: adminToken })).json()).toMatchObject({ bets: 1, stakeCents: 100 });
    expect((await req('GET', '/api/admin/zoom/report?period=today', { token: adminToken })).json()).toMatchObject({ bets: 1, stakeCents: 150 });
    // Pausing a league for Virtual Soccer leaves Zoom Football alone.
    const lid = v.upcoming[0].league.id;
    await req('PATCH', `/api/admin/virtual/leagues/${lid}`, { token: adminToken, body: { active: false } });
    expect((await req('GET', '/api/admin/virtual', { token: adminToken })).json().leagues.find((l: { id: number }) => l.id === lid).active).toBe(false);
    expect((await req('GET', '/api/admin/zoom', { token: adminToken })).json().leagues.find((l: { id: number }) => l.id === lid).active).toBe(true);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });
});

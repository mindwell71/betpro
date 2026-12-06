import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  alias,
  and,
  asc,
  competitions,
  desc,
  eq,
  events,
  gte,
  count,
  inArray,
  lt,
  markets,
  selections,
  sports,
  sql,
  syncRuns,
  teams,
  type DbHandle,
} from '@betpro/db';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { BettingService } from '../betting/betting.service';
import { ApiFootballClient, mapStatus, compactEvents, compactStats, matchPlayers, compactStandings, compactHeadToHead, parseLiveMarkets, parseMarkets, type AfFixture, type AfLiveOddsItem, type AfOddsItem, type ParsedMarket } from './api-football.client';
import { BUDGET_JOBS, parseOperatingHours, RequestBudget, withinOperatingHours, type BudgetJob } from './budget';

export const PROVIDER = 'api-football';
export const API_FOOTBALL_CLIENT = Symbol('API_FOOTBALL_CLIENT');
/** Gives the client for the current key (keys can change in the admin panel at any time). */
export interface ApiFootballSource {
  current(): ApiFootballClient | null;
}
export type SyncJob = BudgetJob;

/** Every API job, how often it runs and which endpoint it calls (shown on the admin dashboard). */
export const JOB_ENDPOINTS: Record<BudgetJob, string> = {
  live_scores: '/fixtures?live=all',
  live_odds: '/odds/live',
  live_details: '/fixtures?ids= (events, statistics)',
  results: '/fixtures?ids=',
  fixtures: '/fixtures?date=',
  odds_near: '/odds?date= (next 48 h)',
  odds_far: '/odds?date= (days 2–7)',
  standings: '/standings',
  teams: '/teams',
  h2h: '/fixtures/headtohead',
  leagues: '/leagues',
};

/**
 * Real fixtures, odds (pre-match and live) and results from API-Football into our catalogue,
 * paced by the daily request budget; settles tickets as results arrive.
 */
@Injectable()
export class SportsSyncService {
  private readonly logger = new Logger('SportsSync');
  readonly budget: RequestBudget;
  /** Fetching hours, Zimbabwe time. */
  readonly hours: { start: number; end: number };
  private budgetLoaded = false;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(API_FOOTBALL_CLIENT) private readonly source: ApiFootballClient | ApiFootballSource | null,
    @Inject(BettingService) private readonly betting: BettingService,
  ) {
    this.hours = parseOperatingHours(config.SYNC_OPERATING_HOURS);
    this.budget = new RequestBudget({
      dailyLimit: config.API_FOOTBALL_DAILY_LIMIT,
      reserve: Math.max(config.API_FOOTBALL_RESERVE, Math.round((config.API_FOOTBALL_DAILY_LIMIT * config.API_FOOTBALL_RESERVE_PERCENT) / 100)),
      resetUtcHour: config.API_FOOTBALL_RESET_UTC_HOUR,
      operatingHours: this.hours.end - this.hours.start,
    });
  }

  private get db() {
    return this.handle.db;
  }

  private get client(): ApiFootballClient | null {
    if (this.source === null || this.source instanceof ApiFootballClient) return this.source;
    return this.source.current();
  }

  get configured(): boolean {
    return this.client !== null;
  }

  /** After a restart, count what each job already used since the last reset (02:00 CAT). */
  private async loadBudget() {
    if (this.budgetLoaded) return;
    this.budgetLoaded = true;
    const since = new Date(this.budget.currentDayStart());
    const rows = await this.db
      .select({ job: syncRuns.job, n: sql<number>`coalesce(sum(${syncRuns.requests}), 0)::int` })
      .from(syncRuns)
      .where(gte(syncRuns.startedAt, since))
      .groupBy(syncRuns.job);
    const known = new Set(this.budget.snapshot().jobs.map((j) => j.job as string));
    for (const r of rows) if (r.n > 0 && known.has(r.job)) this.budget.record(r.job as BudgetJob, r.n);
  }

  /** Calls the API only if the job's budget allows it, and records the request. */
  private async call<T>(job: BudgetJob, fn: (c: ApiFootballClient) => Promise<T>): Promise<T | null> {
    if (!this.budget.allow(job)) return null;
    try {
      return await fn(this.client!);
    } catch (err) {
      this.budget.recordFailure(job);
      throw err;
    } finally {
      // A failed request still counts against the daily quota.
      this.budget.record(job, 1, this.client!.remaining);
    }
  }

  private wantedLeague(id: number) {
    const leagues = this.config.API_FOOTBALL_LEAGUES;
    return leagues.length === 0 || leagues.includes(id);
  }

  private dates(fromDay: number, toDay: number): string[] {
    const out: string[] = [];
    for (let d = fromDay; d <= toDay; d++) out.push(new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10));
    return out;
  }

  private async footballId(): Promise<number> {
    await this.db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football', sortOrder: 1 }).onConflictDoNothing();
    const [s] = await this.db.select({ id: sports.id }).from(sports).where(eq(sports.slug, 'football'));
    return s!.id;
  }

  /* ---------------- fixtures ---------------- */

  async upsertFixture(f: AfFixture, sportId: number): Promise<number> {
    const db = this.db;
    const [comp] = await db
      .insert(competitions)
      .values({ sportId, name: f.league.name, countryName: f.league.country && f.league.country !== 'World' ? f.league.country : null, provider: PROVIDER, externalId: String(f.league.id), logoUrl: f.league.logo ?? null, countryFlagUrl: f.league.flag ?? null, season: f.league.season ?? null })
      .onConflictDoUpdate({
        target: [competitions.provider, competitions.externalId],
        set: { name: f.league.name, ...(f.league.logo ? { logoUrl: f.league.logo } : {}), ...(f.league.flag ? { countryFlagUrl: f.league.flag } : {}), ...(f.league.season ? { season: f.league.season } : {}) },
      })
      .returning({ id: competitions.id });
    const team = async (t: AfFixture['teams']['home']) => {
      const [row] = await db
        .insert(teams)
        .values({ sportId, name: t.name, logoUrl: t.logo, provider: PROVIDER, externalId: String(t.id) })
        .onConflictDoUpdate({ target: [teams.provider, teams.externalId], set: { name: t.name, logoUrl: t.logo } })
        .returning({ id: teams.id });
      return row!.id;
    };
    const [homeId, awayId] = [await team(f.teams.home), await team(f.teams.away)];
    const status = mapStatus(f.fixture.status.short);
    const finished = status === 'finished';
    const values = {
      sportId,
      competitionId: comp!.id,
      homeTeamId: homeId,
      awayTeamId: awayId,
      startsAt: new Date(f.fixture.date),
      status,
      providerStatus: f.fixture.status.short.slice(0, 8),
      elapsedMinutes: f.fixture.status.elapsed,
      homeScore: f.goals.home,
      awayScore: f.goals.away,
      // Markets settle on the 90-minute score; for FT matches that equals the final goals.
      // Half-time score, shown on tickets (HT: 1-0).
      halftimeHomeScore: f.score.halftime?.home ?? null,
      halftimeAwayScore: f.score.halftime?.away ?? null,
      regulationHomeScore: finished ? (f.score.fulltime.home ?? f.goals.home) : null,
      regulationAwayScore: finished ? (f.score.fulltime.away ?? f.goals.away) : null,
      // Only /fixtures?ids= responses carry events and statistics: keep what we have otherwise.
      ...(f.events ? { matchEvents: compactEvents(f.events, f.teams.home.id), detailsUpdatedAt: new Date() } : {}),
      ...(f.events ? { redCards: f.events.filter((e) => /red card/i.test(e.detail ?? '') || (e.type === 'Card' && /second yellow/i.test(e.detail ?? ''))).length } : {}),
      ...(f.statistics ? { matchStats: compactStats(f.statistics, f.teams.home.id) } : {}),
      ...(matchPlayers(f) ? { matchPlayers: matchPlayers(f) } : {}),
      // When the match was first seen finished: tickets settle a few minutes after it.
      finishedAt: finished ? new Date() : null,
    };
    const [ev] = await db
      .insert(events)
      .values({ ...values, provider: PROVIDER, externalId: String(f.fixture.id) })
      .onConflictDoUpdate({
        target: [events.provider, events.externalId],
        set: {
          ...values,
          // Keep the first time it was seen finished (re-fetches must not move it).
          finishedAt: finished ? sql`coalesce(${events.finishedAt}, now())` : null,
          // Remember when the score changes: live prices lock for a short time after a goal.
          scoreChangedAt: sql`case when ${events.homeScore} is distinct from ${f.goals.home}::int or ${events.awayScore} is distinct from ${f.goals.away}::int then now() else ${events.scoreChangedAt} end`,
          // A new red card: live prices lock for a short time, like after a goal.
          ...(values.redCards !== undefined
            ? { redCardAt: sql`case when ${values.redCards}::int > coalesce(${events.redCards}, 0) then now() else ${events.redCardAt} end` }
            : {}),
        },
      })
      .returning({ id: events.id });
    if (status !== 'scheduled' && status !== 'live') {
      // Over, cancelled or postponed: nothing more can be bet on.
      await db.update(markets).set({ open: false }).where(eq(markets.eventId, ev!.id));
    }
    return ev!.id;
  }

  private async upsertFixtures(list: AfFixture[]) {
    const sportId = await this.footballId();
    let n = 0;
    for (const f of list) {
      if (!this.wantedLeague(f.league.id)) continue;
      await this.upsertFixture(f, sportId);
      n++;
    }
    return n;
  }

  /* ---------------- odds ---------------- */

  /**
   * Saves the markets of one match. Markets missing from `parsed` are closed, except, with `keepRecentMs`,
   * ones written within that time (a by-date page can carry fewer markets than the match's own fetch).
   */
  private async writeMarkets(eventId: number, parsed: (ParsedMarket & { suspended?: string[] })[], keepRecentMs = 0) {
    const db = this.db;
    if (parsed.length) {
      // One statement for the markets and one for their selections (a match can have 100+ markets).
      const rows = await db
        .insert(markets)
        .values(parsed.map((m) => ({ eventId, key: m.key, name: m.name, isMain: m.isMain, open: true })))
        .onConflictDoUpdate({ target: [markets.eventId, markets.key], set: { name: sql`excluded.name`, isMain: sql`excluded.is_main`, open: true, updatedAt: sql`now()` } })
        .returning({ id: markets.id, key: markets.key });
      const idByKey = new Map(rows.map((r) => [r.key, r.id]));
      const sel = parsed.flatMap((m) =>
        m.selections.map((s) => ({
          marketId: idByKey.get(m.key)!,
          label: s.label,
          name: s.name,
          odds: s.odds.toFixed(3),
          sortOrder: s.sortOrder,
          open: !(m.suspended ?? []).includes(s.label),
        })),
      );
      for (let i = 0; i < sel.length; i += 1000) {
        await db
          .insert(selections)
          .values(sel.slice(i, i + 1000))
          .onConflictDoUpdate({ target: [selections.marketId, selections.label], set: { odds: sql`excluded.odds`, name: sql`excluded.name`, open: sql`excluded.open` } });
      }
    }
    // Markets the bookmaker no longer offers are closed (never left with stale prices).
    const keys = parsed.map((m) => m.key);
    await db
      .update(markets)
      .set({ open: false })
      .where(
        and(
          eq(markets.eventId, eventId),
          keys.length ? sql`${markets.key} not in (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})` : undefined,
          keepRecentMs > 0 ? sql`${markets.updatedAt} < now() - make_interval(secs => ${keepRecentMs / 1000})` : undefined,
        ),
      );
  }

  /** Pre-match odds of one match. `from: 'page'` = a by-date page, which never closes markets the match's own fetch added in the last 4 hours. */
  async applyOdds(item: AfOddsItem, from: 'page' | 'match' = 'match'): Promise<number> {
    const [ev] = await this.db
      .select({ id: events.id, status: events.status })
      .from(events)
      .where(and(eq(events.provider, PROVIDER), eq(events.externalId, String(item.fixture.id))));
    if (!ev || ev.status !== 'scheduled') return 0;
    const parsed = mergeBookmakers(item.bookmakers, this.config.API_FOOTBALL_BOOKMAKER);
    await this.writeMarkets(ev.id, parsed, from === 'page' ? 4 * 3_600_000 : 0);
    return parsed.length;
  }

  /** One match's odds; if anything in it cannot be read, that match is skipped and logged, never the whole page. */
  private async applyOddsSafely(item: AfOddsItem, from: 'page' | 'match'): Promise<number> {
    try {
      return await this.applyOdds(item, from);
    } catch (err) {
      this.logger.warn(`Odds for fixture ${item?.fixture?.id} skipped: ${err instanceof Error ? err.message : err}`);
      return 0;
    }
  }

  /** In-play prices for one match. Blocked/stopped matches have every market suspended. */
  async applyLiveOdds(item: AfLiveOddsItem): Promise<boolean> {
    const [ev] = await this.db
      .select({ id: events.id, status: events.status })
      .from(events)
      .where(and(eq(events.provider, PROVIDER), eq(events.externalId, String(item.fixture.id))));
    if (!ev) return false;
    if (item.status?.blocked || item.status?.stopped || item.status?.finished) {
      await this.db.update(markets).set({ open: false }).where(eq(markets.eventId, ev.id));
      return false;
    }
    const parsed = parseLiveMarkets(item.odds);
    await this.writeMarkets(ev.id, parsed);
    // The same response carries the score and minute: update them too, for free.
    const homeGoals = item.teams?.home?.goals;
    const awayGoals = item.teams?.away?.goals;
    await this.db
      .update(events)
      .set({
        liveOddsUpdatedAt: new Date(),
        ...(ev.status === 'scheduled' ? { status: 'live' as const } : {}),
        ...(typeof homeGoals === 'number' && typeof awayGoals === 'number'
          ? {
              homeScore: homeGoals,
              awayScore: awayGoals,
              scoreChangedAt: sql`case when ${events.homeScore} is distinct from ${homeGoals}::int or ${events.awayScore} is distinct from ${awayGoals}::int then now() else ${events.scoreChangedAt} end`,
            }
          : {}),
        ...(typeof item.fixture.status?.elapsed === 'number' ? { elapsedMinutes: item.fixture.status.elapsed } : {}),
      })
      .where(eq(events.id, ev.id));
    return parsed.length > 0;
  }

  /* ---------------- jobs ---------------- */

  operating(at = new Date()) {
    return withinOperatingHours(this.hours, at);
  }

  hoursText() {
    const h = (n: number) => `${String(n % 24).padStart(2, '0')}:00`;
    return `${h(this.hours.start)}–${this.hours.end === 24 ? 'midnight' : h(this.hours.end)}`;
  }

  private async run(job: SyncJob, work: () => Promise<Record<string, unknown>>) {
    if (!this.client) return { skipped: 'API_FOOTBALL_KEY is not set' };
    if (!this.operating()) return { skipped: `outside fetching hours (${this.hoursText()} Zimbabwe time)` };
    const client = this.client;
    await this.loadBudget();
    const before = client.requests;
    const [row] = await this.db.insert(syncRuns).values({ job }).returning({ id: syncRuns.id });
    try {
      const summary = await work();
      const used = client.requests - before;
      await this.db
        .update(syncRuns)
        .set({ finishedAt: new Date(), ok: true, requests: used, summary: { ...summary, remaining: client.remaining } })
        .where(eq(syncRuns.id, row!.id));
      return summary;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`${job} sync failed: ${message}`);
      await this.db.update(syncRuns).set({ finishedAt: new Date(), ok: false, requests: client.requests - before, error: message.slice(0, 500) }).where(eq(syncRuns.id, row!.id));
      throw err;
    }
  }

  /** Fixtures for today and the next API_FOOTBALL_DAYS_AHEAD days (1 request per day). */
  /**
   * The worker checks every hour and imports the leagues when the last good import is more than a
   * day old (or never happened, e.g. the key was only just added, or the last try failed).
   */
  async syncLeaguesIfDue() {
    if (!this.client) return { skipped: 'API_FOOTBALL_KEY is not set' };
    const [last] = await this.db
      .select({ at: syncRuns.finishedAt })
      .from(syncRuns)
      .where(and(eq(syncRuns.job, 'leagues'), eq(syncRuns.ok, true), gte(syncRuns.finishedAt, new Date(Date.now() - 23 * 3_600_000))))
      .orderBy(desc(syncRuns.finishedAt))
      .limit(1);
    if (last) return { skipped: 'imported in the last day' };
    return this.syncLeagues();
  }

  /**
   * Every country and all its leagues and cups that API-Football covers — a single request.
   * Staff can then pick top leagues; matches are imported for them as soon as fixtures appear.
   */
  syncLeagues() {
    return this.run('leagues', async () => {
      const list = await this.call('leagues', (c) => c.leagues());
      if (!list) return { budgetPaused: true };
      const sportId = await this.footballId();
      let leagues = 0;
      for (const l of list) {
        if (!this.wantedLeague(l.league.id)) continue;
        const country = l.country.name && l.country.name !== 'World' ? l.country.name.slice(0, 80) : null;
        const values = {
          name: l.league.name.slice(0, 120),
          countryName: country,
          countryCode: l.country.code?.slice(0, 8) ?? null,
          countryFlagUrl: l.country.flag?.slice(0, 300) ?? null,
          logoUrl: l.league.logo?.slice(0, 300) ?? null,
          leagueType: l.league.type?.slice(0, 20) ?? null,
        };
        await this.db
          .insert(competitions)
          .values({ sportId, provider: PROVIDER, externalId: String(l.league.id), ...values })
          .onConflictDoUpdate({ target: [competitions.provider, competitions.externalId], set: values });
        leagues++;
      }
      return { leagues, countries: new Set(list.map((l) => l.country.name)).size };
    });
  }

  syncFixtures() {
    return this.run('fixtures', async () => {
      let fixtures = 0;
      for (const date of this.dates(0, this.config.API_FOOTBALL_DAYS_AHEAD)) {
        const list = await this.call('fixtures', (c) => c.fixturesByDate(date));
        if (!list) return { fixtures, budgetPaused: true };
        fixtures += await this.upsertFixtures(list);
      }
      return { fixtures };
    });
  }

  /** Where each odds job stopped when it ran out of requests or pages, so the next run carries on from there. */
  private readonly oddsResume: Partial<Record<'odds_near' | 'odds_far', { date: string; page: number }>> = {};

  /**
   * Pre-match odds for every page of every date. When a run stops early (request budget or page cap),
   * the next run starts where it stopped instead of at page 1 again, so later pages and later days
   * (upcoming matches) are always reached.
   */
  private async oddsForDates(job: 'odds_near' | 'odds_far', dates: string[]) {
    let priced = 0;
    let pages = 0;
    const resume = this.oddsResume[job];
    const at = resume ? dates.indexOf(resume.date) : -1;
    const order = at > 0 ? [...dates.slice(at), ...dates.slice(0, at)] : dates;
    let first = at >= 0 ? resume!.page : 1;
    for (const date of order) {
      for (let page = first, total = first; page <= total; page++) {
        if (pages >= this.config.API_FOOTBALL_MAX_ODDS_PAGES) {
          this.oddsResume[job] = { date, page };
          return { priced, pages, pageCap: true };
        }
        const res = await this.call(job, (c) => c.oddsByDate(date, page));
        if (!res) {
          this.oddsResume[job] = { date, page };
          return { priced, pages, budgetPaused: true };
        }
        pages++;
        total = res.totalPages;
        for (const item of res.items) if ((await this.applyOddsSafely(item, 'page')) > 0) priced++;
      }
      first = 1;
    }
    delete this.oddsResume[job];
    return { priced, pages };
  }

  /** Pre-match odds for the next 48 hours, then matches that came back with few markets are fetched one by one. */
  syncOddsNear() {
    return this.run('odds_near', async () => {
      const res = await this.oddsForDates('odds_near', this.dates(0, 1));
      if ('budgetPaused' in res) return res;
      return { ...res, ...(await this.fillThinOdds('odds_near')) };
    });
  }

  /** When each match was last fetched on its own (not again within 3 hours), and how many markets that gave. */
  private readonly fillTried = new Map<number, number>();
  private readonly fullCount = new Map<number, number>();
  private readonly noOddsYet = new Map<number, number>();

  /**
   * Upcoming matches (next API_FOOTBALL_DAYS_AHEAD days, soonest first) with fewer than
   * SYNC_ODDS_FILL_BELOW_MARKETS open markets, or fewer than their own fetch last gave: their odds are
   * fetched on their own (/odds?fixture=), which can return markets the by-date pages left out.
   */
  private async fillThinOdds(job: 'odds_near' | 'odds_far' = 'odds_near') {
    // The 48-hour run fills the next 48 hours (ready for the morning); the later run, days 2-7.
    const window =
      job === 'odds_near'
        ? sql`${events.startsAt} between now() and now() + interval '48 hours'`
        : sql`${events.startsAt} > now() + interval '48 hours' and ${events.startsAt} < now() + make_interval(days => ${this.config.API_FOOTBALL_DAYS_AHEAD + 1})`;
    const below = this.config.SYNC_ODDS_FILL_BELOW_MARKETS;
    const max = this.config.SYNC_ODDS_FILL_MAX_PER_RUN;
    if (below === 0 || max === 0) return {};
    const thin = await this.db
      .select({ id: events.id, externalId: events.externalId })
      .from(events)
      .where(
        and(
          eq(events.provider, PROVIDER),
          eq(events.status, 'scheduled'),
          window,
        ),
      )
      .orderBy(events.startsAt)
      .then(async (rows) => {
        if (rows.length === 0) return [];
        const counts = await this.db
          .select({ eventId: markets.eventId, n: count() })
          .from(markets)
          .where(and(inArray(markets.eventId, rows.map((r) => r.id)), eq(markets.open, true)))
          .groupBy(markets.eventId);
        const n = new Map(counts.map((c) => [c.eventId, Number(c.n)]));
        // Matches with no prices at all first, then thin ones; soonest first within each.
        return rows
          .map((r) => ({ ...r, open: n.get(r.id) ?? 0 }))
          .filter((r) => r.open < Math.max(below, this.fullCount.get(r.id) ?? 0))
          .sort((a, b) => Number(a.open > 0) - Number(b.open > 0));
      });
    const now = Date.now();
    // Asked again after 3 hours, also when API-Football had no odds for it yet: no match is left without.
    for (const [id, at] of this.fillTried) if (now - at > 3 * 3_600_000) this.fillTried.delete(id);
    for (const [id, at] of this.noOddsYet) if (now - at > 3 * 3_600_000) this.noOddsYet.delete(id);
    const due = thin.filter((t) => !this.fillTried.has(t.id) && !this.noOddsYet.has(t.id)).slice(0, max);
    let filled = 0;
    for (const t of due) {
      const items = await this.call(job, (c) => c.oddsByFixture(Number(t.externalId)));
      if (!items) return { thinMatches: thin.length, filled, budgetPaused: true };
      this.fillTried.set(t.id, now);
      if (items.length === 0) this.noOddsYet.set(t.id, now);
      for (const item of items) {
        const got = await this.applyOddsSafely(item, 'match');
        if (got > 0) {
          filled++;
          this.fullCount.set(t.id, got);
        }
      }
    }
    return { thinMatches: thin.length, filled };
  }

  /** Pre-match odds for later days (refreshed less often). */
  syncOddsFar() {
    return this.run('odds_far', async () => {
      const res = await this.oddsForDates('odds_far', this.dates(2, this.config.API_FOOTBALL_DAYS_AHEAD));
      if ('budgetPaused' in res) return res;
      // Then matches of the week still without (enough) prices, one by one.
      return { ...res, ...(await this.fillThinOdds('odds_far')) };
    });
  }

  /** Matches in play now (from our own database: no request). */
  private async liveEventIds(): Promise<number[]> {
    const rows = await this.db
      .select({ externalId: events.externalId })
      .from(events)
      .where(and(eq(events.provider, PROVIDER), eq(events.status, 'live')))
      .orderBy(events.startsAt)
      .limit(400);
    return rows.map((r) => Number(r.externalId)).filter(Number.isInteger);
  }

  /** True when a match is in play, or one is due to start within 10 minutes (or should have by now). */
  private async anyMatchActive(): Promise<boolean> {
    const [row] = await this.db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.provider, PROVIDER),
          sql`(${events.status} = 'live' or (${events.status} = 'scheduled' and ${events.startsAt} between now() - interval '3 hours' and now() + interval '10 minutes'))`,
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** Live scores and minutes for every match in play (1 request). Skipped when no match is on or about to start. */
  syncLiveScores() {
    return this.run('live_scores', async () => {
      if (!(await this.anyMatchActive())) return { quiet: true };
      const list = await this.call('live_scores', (c) => c.liveFixtures());
      if (!list) return { budgetPaused: true };
      return { live: await this.upsertFixtures(list) };
    });
  }

  /** Live odds for every match in play (1 request). Skipped when nothing is live. */
  syncLiveOdds() {
    return this.run('live_odds', async () => {
      if ((await this.liveEventIds()).length === 0) return { quiet: true };
      const items = await this.call('live_odds', (c) => c.liveOdds());
      if (!items) return { budgetPaused: true };
      let priced = 0;
      for (const item of items) {
        // One bad match never stops the others.
        try {
          if (await this.applyLiveOdds(item)) priced++;
        } catch (err) {
          this.logger.warn(`Live odds for fixture ${item?.fixture?.id} skipped: ${err instanceof Error ? err.message : err}`);
        }
      }
      return { matches: items.length, priced };
    });
  }

  /** Goals, cards, substitutions and statistics of every live match: 20 matches per request. */
  syncLiveDetails() {
    return this.run('live_details', async () => {
      const ids = await this.liveEventIds();
      if (ids.length === 0) return { quiet: true };
      let matches = 0;
      for (let i = 0; i < ids.length; i += 20) {
        const list = await this.call('live_details', (c) => c.fixturesByIds(ids.slice(i, i + 20)));
        if (!list) return { matches, budgetPaused: true };
        matches += await this.upsertFixtures(list);
      }
      return { matches };
    });
  }

  /**
   * League tables, hourly, for leagues and cups with matches today or in the next 7 days (1 request
   * per league: the API has no bulk table endpoint). Top leagues and the oldest tables go first.
   */
  syncStandings() {
    return this.run('standings', async () => {
      const due = await this.db
        .select({ id: competitions.id, externalId: competitions.externalId, season: competitions.season })
        .from(competitions)
        .where(
          and(
            eq(competitions.provider, PROVIDER),
            sql`${competitions.season} is not null`,
            sql`(${competitions.standingsUpdatedAt} is null or ${competitions.standingsUpdatedAt} < now() - make_interval(mins => ${Math.max(5, this.config.SYNC_STANDINGS_MINUTES - 5)}))`,
            sql`exists (select 1 from ${events} e where e.competition_id = ${competitions.id} and e.status in ('scheduled', 'live') and e.starts_at < now() + make_interval(days => ${this.config.API_FOOTBALL_DAYS_AHEAD + 1}))`,
          ),
        )
        .orderBy(desc(competitions.top), sql`${competitions.standingsUpdatedAt} asc nulls first`)
        .limit(this.config.SYNC_STANDINGS_MAX_PER_RUN);
      let tables = 0;
      for (const c of due) {
        const groups = await this.call('standings', (cl) => cl.standings(Number(c.externalId), c.season!));
        if (!groups) return { tables, due: due.length, budgetPaused: true };
        await this.db.update(competitions).set({ standings: compactStandings(groups), standingsUpdatedAt: new Date() }).where(eq(competitions.id, c.id));
        tables++;
      }
      return { tables };
    });
  }

  /**
   * Head to head for matches in the next 48 hours (1 request per match, refreshed once a day):
   * top leagues and the soonest kick-offs first.
   */
  syncHeadToHead() {
    return this.run('h2h', async () => {
      const max = this.config.SYNC_H2H_MAX_PER_RUN;
      if (max === 0) return { skipped: 'SYNC_H2H_MAX_PER_RUN is 0' };
      const home = alias(teams, 'h2h_home');
      const away = alias(teams, 'h2h_away');
      const due = await this.db
        .select({ id: events.id, homeExt: home.externalId, awayExt: away.externalId })
        .from(events)
        .innerJoin(competitions, eq(competitions.id, events.competitionId))
        .innerJoin(home, eq(home.id, events.homeTeamId))
        .innerJoin(away, eq(away.id, events.awayTeamId))
        .where(
          and(
            eq(events.provider, PROVIDER),
            eq(events.status, 'scheduled'),
            sql`${events.startsAt} between now() and now() + interval '48 hours'`,
            sql`(${events.headToHeadUpdatedAt} is null or ${events.headToHeadUpdatedAt} < now() - interval '24 hours')`,
          ),
        )
        .orderBy(desc(competitions.top), asc(events.startsAt))
        .limit(max);
      let matches = 0;
      for (const d of due) {
        const a = Number(d.homeExt);
        const b = Number(d.awayExt);
        if (!Number.isInteger(a) || !Number.isInteger(b)) continue;
        const list = await this.call('h2h', (c) => c.headToHead(a, b));
        if (!list) return { matches, due: due.length, budgetPaused: true };
        await this.db.update(events).set({ headToHead: compactHeadToHead(list), headToHeadUpdatedAt: new Date() }).where(eq(events.id, d.id));
        matches++;
      }
      return { matches };
    });
  }

  /** Team information (country, founded, stadium) once a day per league with matches this week: 1 request per league. */
  syncTeams() {
    return this.run('teams', async () => {
      const due = await this.db
        .select({ externalId: competitions.externalId, season: competitions.season })
        .from(competitions)
        .where(
          and(
            eq(competitions.provider, PROVIDER),
            sql`${competitions.season} is not null`,
            sql`exists (
              select 1 from ${events} e join ${teams} t on t.id in (e.home_team_id, e.away_team_id)
              where e.competition_id = ${competitions.id} and e.status in ('scheduled', 'live') and e.starts_at < now() + make_interval(days => ${this.config.API_FOOTBALL_DAYS_AHEAD + 1})
                and (t.info_updated_at is null or t.info_updated_at < now() - make_interval(hours => ${this.config.SYNC_TEAMS_HOURS}))
            )`,
          ),
        )
        .orderBy(desc(competitions.top))
        .limit(400);
      let leagues = 0;
      let updated = 0;
      for (const c of due) {
        const list = await this.call('teams', (cl) => cl.teams(Number(c.externalId), c.season!));
        if (!list) return { leagues, updated, budgetPaused: true };
        leagues++;
        for (const t of list) {
          const rows = await this.db
            .update(teams)
            .set({
              country: t.team.country?.slice(0, 80) ?? null,
              founded: typeof t.team.founded === 'number' && t.team.founded > 1800 && t.team.founded < 2100 ? t.team.founded : null,
              venueName: t.venue?.name?.slice(0, 120) ?? null,
              venueCity: t.venue?.city?.slice(0, 80) ?? null,
              infoUpdatedAt: new Date(),
            })
            .where(and(eq(teams.provider, PROVIDER), eq(teams.externalId, String(t.team.id))))
            .returning({ id: teams.id });
          updated += rows.length;
        }
      }
      return { leagues, updated };
    });
  }

  /** Final results for matches that should be over, then settles tickets. */
  syncResults() {
    return this.run('results', async () => {
      const due = await this.db
        .select({ externalId: events.externalId })
        .from(events)
        .where(
          and(
            eq(events.provider, PROVIDER),
            inArray(events.status, ['scheduled', 'live', 'postponed']),
            lt(events.startsAt, new Date(Date.now() - 105 * 60_000)),
            sql`${events.startsAt} > now() - interval '3 days'`,
          ),
        )
        .orderBy(events.startsAt)
        .limit(200);
      const ids = due.map((d) => Number(d.externalId)).filter(Number.isInteger);
      let results = 0;
      for (let i = 0; i < ids.length; i += 20) {
        const list = await this.call('results', (c) => c.fixturesByIds(ids.slice(i, i + 20)));
        if (!list) break;
        results += await this.upsertFixtures(list);
      }
      const finals = await this.fetchFinalDetails();
      return { results, ...finals, settled: await this.betting.settlePending() };
    });
  }

  /**
   * Final statistics, events and line-ups of finished matches that still have open bets, fetched
   * once a few minutes after the end (the feed completes them shortly after the whistle). Markets
   * like corners, cards and goal scorers are settled from them.
   */
  async fetchFinalDetails() {
    const due = await this.db
      .select({ id: events.id, externalId: events.externalId })
      .from(events)
      .where(
        and(
          eq(events.provider, PROVIDER),
          eq(events.status, 'finished'),
          sql`${events.finalDetailsAt} is null`,
          sql`${events.finishedAt} < now() - make_interval(mins => ${Math.max(1, this.config.SETTLE_DELAY_MINUTES - 1)})`,
          sql`${events.finishedAt} > now() - interval '4 days'`,
          sql`exists (select 1 from ticket_selections ts where ts.event_id = ${events.id} and ts.result = 'pending')`,
        ),
      )
      .orderBy(events.finishedAt)
      .limit(100);
    let finalDetails = 0;
    let corrected = 0;
    for (let i = 0; i < due.length; i += 20) {
      const part = due.slice(i, i + 20);
      const list = await this.call('results', (c) => c.fixturesByIds(part.map((d) => Number(d.externalId)).filter(Number.isInteger)));
      if (!list) break;
      await this.upsertFixtures(list);
      await this.db.update(events).set({ finalDetailsAt: new Date() }).where(inArray(events.id, part.map((d) => d.id)));
      finalDetails += part.length;
      // The score may have been corrected since the whistle: re-check anything already settled.
      for (const d of part) corrected += await this.betting.recheckEvent(d.id);
    }
    return { finalDetails, ...(await this.verifyResults()), corrected };
  }

  /**
   * Late official corrections: about an hour after the end, finished matches with settled bets are
   * fetched once more; if the score or statistics changed, the affected tickets are recalculated.
   */
  async verifyResults() {
    const due = await this.db
      .select({ id: events.id, externalId: events.externalId })
      .from(events)
      .where(
        and(
          eq(events.provider, PROVIDER),
          eq(events.status, 'finished'),
          sql`${events.resultVerifiedAt} is null`,
          sql`${events.finishedAt} < now() - interval '60 minutes'`,
          sql`${events.finishedAt} > now() - interval '3 days'`,
          sql`exists (select 1 from ticket_selections ts where ts.event_id = ${events.id})`,
        ),
      )
      .orderBy(events.finishedAt)
      .limit(100);
    let verified = 0;
    let recorrected = 0;
    for (let i = 0; i < due.length; i += 20) {
      const part = due.slice(i, i + 20);
      const list = await this.call('results', (c) => c.fixturesByIds(part.map((d) => Number(d.externalId)).filter(Number.isInteger)));
      if (!list) break;
      await this.upsertFixtures(list);
      await this.db.update(events).set({ resultVerifiedAt: new Date() }).where(inArray(events.id, part.map((d) => d.id)));
      for (const d of part) recorrected += await this.betting.recheckEvent(d.id);
      verified += part.length;
    }
    return { verified, recorrected };
  }

  /** How often a job runs, in words (admin dashboard). */
  frequency(job: BudgetJob): string {
    const c = this.config;
    const secs = (n: number) => (n % 60 === 0 ? mins(n / 60) : `every ${n} s`);
    const mins = (n: number) => (n % 60 === 0 ? (n === 60 ? 'every hour' : `every ${n / 60} h`) : `every ${n} min`);
    switch (job) {
      case 'live_scores':
        return `${secs(c.SYNC_LIVE_SCORES_SECONDS)} (only while matches are on)`;
      case 'live_odds':
        return `${secs(c.SYNC_LIVE_ODDS_SECONDS)} (only while matches are live)`;
      case 'live_details':
        return `${secs(c.SYNC_LIVE_DETAILS_SECONDS)} (only while matches are live)`;
      case 'results':
        return secs(c.SYNC_RESULTS_SECONDS);
      case 'fixtures':
        return mins(c.SYNC_FIXTURES_MINUTES);
      case 'odds_near':
        return mins(c.SYNC_ODDS_NEAR_MINUTES);
      case 'odds_far':
        return mins(c.SYNC_ODDS_FAR_MINUTES);
      case 'standings':
        return mins(c.SYNC_STANDINGS_MINUTES);
      case 'h2h':
        return `${mins(c.SYNC_H2H_MINUTES)} (each match once a day)`;
      case 'teams':
        return c.SYNC_TEAMS_HOURS === 24 ? 'once a day' : `every ${c.SYNC_TEAMS_HOURS} h`;
      case 'leagues':
        return 'once a day';
    }
  }

  /**
   * "Diagnose" button (admin): a handful of real requests with the stored key, compared with what the
   * site has, written as plain findings. About 5 requests; nothing is changed.
   */
  async diagnose() {
    const c = this.client;
    const findings: { level: 'ok' | 'warn' | 'bad'; text: string }[] = [];
    if (!c) return { checkedAt: new Date().toISOString(), requests: 0, findings: [{ level: 'bad' as const, text: 'No API-Football key is set. Enter it under Integrations.' }], samples: [] };
    const before = c.requests;
    const fail = (what: string, err: unknown) => findings.push({ level: 'bad', text: `${what} failed: ${err instanceof Error ? err.message : String(err)}` });
    const today = new Date().toISOString().slice(0, 10);

    // 1. The account.
    try {
      const st = await c.status();
      const a = { plan: st.plan, active: st.active, end: st.endsAt, used: st.requestsToday, limit: st.dailyLimit };
      if (!a.active) findings.push({ level: 'bad', text: `The API-Football subscription (${a.plan ?? 'plan unknown'}) is NOT active. Nothing can be fetched until it is renewed.` });
      else findings.push({ level: 'ok', text: `Subscription ${a.plan ?? ''} is active${a.end ? ` until ${a.end.slice(0, 10)}` : ''}.` });
      if (a.used !== null && a.limit !== null) {
        const left = a.limit - a.used;
        findings.push({ level: left <= 0 ? 'bad' : left < a.limit * 0.05 ? 'warn' : 'ok', text: `Requests today (API-Football's own count): ${a.used.toLocaleString()} of ${a.limit.toLocaleString()} used, ${Math.max(0, left).toLocaleString()} left.` });
        if (a.limit !== this.config.API_FOOTBALL_DAILY_LIMIT) findings.push({ level: 'warn', text: `Your plan allows ${a.limit.toLocaleString()} a day but the site is set for ${this.config.API_FOOTBALL_DAILY_LIMIT.toLocaleString()} (API_FOOTBALL_DAILY_LIMIT).` });
      }
    } catch (err) {
      fail('Checking the account', err);
    }

    // 2. Today's matches: API-Football against the site.
    try {
      const list = await c.fixturesByDate(today);
      const wanted = list.filter((f) => this.wantedLeague(f.league.id));
      const ids = list.map((f) => String(f.fixture.id));
      const stored = ids.length
        ? Number((await this.db.select({ n: count() }).from(events).where(and(eq(events.provider, PROVIDER), inArray(events.externalId, ids))))[0]?.n ?? 0)
        : 0;
      const countries = new Set(list.map((f) => f.league.country ?? 'World')).size;
      const leagues = new Set(list.map((f) => f.league.id)).size;
      findings.push({ level: 'ok', text: `API-Football has ${list.length.toLocaleString()} matches today (${today}, UTC) in ${leagues} leagues from ${countries} countries.` });
      if (wanted.length < list.length) findings.push({ level: 'warn', text: `Only ${wanted.length} of them are in the leagues the site is limited to (API_FOOTBALL_LEAGUES). Clear that setting to take every league.` });
      findings.push({ level: stored >= wanted.length ? 'ok' : 'warn', text: `The site has stored ${stored.toLocaleString()} of them.${stored < wanted.length ? ' The rest arrive at the next fixtures run (every 15 minutes), or press "Run now" on Upcoming fixtures.' : ''}` });
    } catch (err) {
      fail("Fetching today's matches", err);
    }

    // 3. Leagues and countries the site knows.
    const [comp] = await this.db.select({ leagues: count(), countries: sql<number>`count(distinct ${competitions.countryName})` }).from(competitions).where(eq(competitions.provider, PROVIDER));
    findings.push({
      level: Number(comp?.leagues ?? 0) > 0 ? 'ok' : 'bad',
      text: Number(comp?.leagues ?? 0) > 0 ? `The site knows ${Number(comp!.leagues).toLocaleString()} leagues in ${Number(comp!.countries)} countries.` : 'The site has no leagues yet: the daily leagues import has not run. Press "Import now" under Leagues.',
    });

    // 4. Odds for today: how many matches API-Football has prices for, and what one sends.
    const samples: { match: string; bookmakers: number; bets: number; options: number; marketsWeMake: number; marketsStored: number }[] = [];
    try {
      const page = await c.oddsByDate(today, 1);
      findings.push({ level: page.totalPages > 0 ? 'ok' : 'bad', text: `API-Football has odds for about ${(page.totalPages * 10).toLocaleString()} matches today (${page.totalPages} pages of 10).` });
      for (const item of page.items.slice(0, 3)) {
        const [ev] = await this.db.select({ id: events.id, home: events.homeTeamId }).from(events).where(and(eq(events.provider, PROVIDER), eq(events.externalId, String(item.fixture.id))));
        const storedN = ev ? Number((await this.db.select({ n: count() }).from(markets).where(and(eq(markets.eventId, ev.id), eq(markets.open, true))))[0]?.n ?? 0) : 0;
        samples.push({
          match: `Fixture ${item.fixture.id}${ev ? '' : ' (not stored on the site)'}`,
          bookmakers: item.bookmakers.length,
          bets: new Set(item.bookmakers.flatMap((b) => b.bets.map((x) => x.id))).size,
          options: item.bookmakers.reduce((n, b) => n + b.bets.reduce((m, x) => m + x.values.length, 0), 0),
          marketsWeMake: mergeBookmakers(item.bookmakers, this.config.API_FOOTBALL_BOOKMAKER).length,
          marketsStored: storedN,
        });
      }
    } catch (err) {
      fail("Fetching today's odds", err);
    }

    // 5. One upcoming match the site has without prices: does API-Football have odds for it?
    try {
      const [bare] = await this.db
        .select({ id: events.id, externalId: events.externalId })
        .from(events)
        .where(
          and(
            eq(events.provider, PROVIDER),
            eq(events.status, 'scheduled'),
            sql`${events.startsAt} between now() and now() + interval '48 hours'`,
            sql`not exists (select 1 from ${markets} m where m.event_id = ${events.id} and m.open)`,
          ),
        )
        .orderBy(asc(events.startsAt))
        .limit(1);
      if (bare) {
        const items = await c.oddsByFixture(Number(bare.externalId));
        const n = items.reduce((k, i) => k + mergeBookmakers(i.bookmakers, this.config.API_FOOTBALL_BOOKMAKER).length, 0);
        findings.push(
          n > 0
            ? { level: 'warn', text: `Fixture ${bare.externalId} has no prices on the site, but API-Football has ${n} markets for it: they will be fetched by the next odds run.` }
            : { level: 'ok', text: `Fixture ${bare.externalId} has no prices on the site, and API-Football has none for it either: the bookmakers have not priced it (it is hidden until they do).` },
        );
      } else findings.push({ level: 'ok', text: 'Every match in the next 48 hours already has prices on the site.' });
    } catch (err) {
      fail('Checking a match without prices', err);
    }

    const used = c.requests - before;
    this.budget.record('fixtures', used);
    return { checkedAt: new Date().toISOString(), requests: used, findings, samples };
  }

  /** Status for the admin dashboard: recent runs and today's usage per job since 02:00 CAT. */
  async status() {
    await this.loadBudget();
    const dayStart = new Date(this.budget.currentDayStart());
    const [rows, usage, [cleanup]] = await Promise.all([
      this.db
        .select({ job: syncRuns.job, startedAt: syncRuns.startedAt, finishedAt: syncRuns.finishedAt, ok: syncRuns.ok, requests: syncRuns.requests, summary: syncRuns.summary, error: syncRuns.error })
        .from(syncRuns)
        .orderBy(desc(syncRuns.id))
        .limit(15),
      this.db
        .select({
          job: syncRuns.job,
          requests: sql<number>`coalesce(sum(${syncRuns.requests}), 0)::int`,
          failed: sql<number>`(count(*) filter (where ${syncRuns.ok} = false))::int`,
          lastOkAt: sql<string | null>`max(${syncRuns.finishedAt}) filter (where ${syncRuns.ok})`,
        })
        .from(syncRuns)
        .where(gte(syncRuns.startedAt, dayStart))
        .groupBy(syncRuns.job),
      this.db
        .select({ finishedAt: syncRuns.finishedAt, ok: syncRuns.ok, summary: syncRuns.summary, error: syncRuns.error })
        .from(syncRuns)
        .where(eq(syncRuns.job, 'cleanup'))
        .orderBy(desc(syncRuns.id))
        .limit(1),
    ]);
    const [leaguesRun] = await this.db
      .select({ finishedAt: syncRuns.finishedAt, ok: syncRuns.ok, summary: syncRuns.summary, error: syncRuns.error })
      .from(syncRuns)
      .where(eq(syncRuns.job, 'leagues'))
      .orderBy(desc(syncRuns.id))
      .limit(1);
    const errors = await this.db
      .select({ job: syncRuns.job, startedAt: syncRuns.startedAt, requests: syncRuns.requests, error: syncRuns.error })
      .from(syncRuns)
      .where(and(gte(syncRuns.startedAt, dayStart), eq(syncRuns.ok, false)))
      .orderBy(desc(syncRuns.id))
      .limit(10);
    // The API's own count of requests left today, from the latest run that saw it.
    const [last] = await this.db
      .select({ remaining: sql<number | null>`(${syncRuns.summary}->>'remaining')::int` })
      .from(syncRuns)
      .where(and(gte(syncRuns.startedAt, dayStart), sql`${syncRuns.summary}->>'remaining' is not null`))
      .orderBy(desc(syncRuns.id))
      .limit(1);
    // How complete the catalogue is: upcoming matches (7 days), how many have odds, average markets each.
    const [cat] = await this.db.execute<{ matches: number; priced: number; avg: number | null; max: number | null }>(sql`
      select count(*)::int as matches, count(*) filter (where n > 0)::int as priced,
             round(avg(n) filter (where n > 0), 1)::float as avg, max(n)::int as max
      from (
        select e.id, (select count(*) from ${markets} m where m.event_id = e.id and m.open) as n
        from ${events} e
        where e.status = 'scheduled' and e.starts_at between now() and now() + interval '8 days'
      ) t`);
    // The same, day by day (Zimbabwe time), so a day with missing odds stands out.
    const perDay = await this.db.execute<{ day: string; matches: number; priced: number }>(sql`
      select to_char((e.starts_at at time zone 'Africa/Harare')::date, 'YYYY-MM-DD') as day, count(*)::int as matches,
             count(*) filter (where exists (select 1 from ${markets} m where m.event_id = e.id and m.open))::int as priced
      from ${events} e
      where e.status = 'scheduled' and e.starts_at between now() and now() + interval '8 days'
      group by 1 order by 1`);
    const snap = this.budget.snapshot();
    const byJob = new Map(usage.map((u) => [u.job, u]));
    const usedToday = usage.filter((u) => (BUDGET_JOBS as string[]).includes(u.job)).reduce((a, u) => a + Number(u.requests), 0);
    const limit = this.config.API_FOOTBALL_DAILY_LIMIT;
    return {
      configured: this.configured,
      bookmaker: this.config.API_FOOTBALL_BOOKMAKER,
      dailyLimit: limit,
      reserve: snap.reserve,
      usedToday,
      remainingToday: Math.max(0, Math.min(limit - usedToday, last?.remaining ?? Number.POSITIVE_INFINITY)),
      apiRemaining: last?.remaining ?? null,
      maxPerMinute: this.config.API_FOOTBALL_MAX_PER_MINUTE,
      operatingHours: this.hoursText(),
      operatingNow: this.operating(),
      dayStartedAt: snap.dayStartedAt,
      nextResetAt: snap.nextResetAt,
      jobs: snap.jobs.map((j) => ({
        job: j.job,
        endpoint: JOB_ENDPOINTS[j.job],
        every: this.frequency(j.job),
        share: j.share,
        usedToday: Number(byJob.get(j.job)?.requests ?? 0),
        failedToday: Number(byJob.get(j.job)?.failed ?? 0),
        lastOkAt: byJob.get(j.job)?.lastOkAt ?? null,
      })),
      errors: errors.map((e) => ({ ...e, startedAt: e.startedAt.toISOString() })),
      catalogueByDay: [...perDay].map((d) => ({ day: d.day, matches: Number(d.matches), withOdds: Number(d.priced) })),
      catalogue: { upcomingMatches: Number(cat?.matches ?? 0), withOdds: Number(cat?.priced ?? 0), avgMarkets: cat?.avg ?? 0, maxMarkets: cat?.max ?? 0 },
      runs: rows.map((r) => ({ ...r, startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null })),
      cleanup: cleanup ? { finishedAt: cleanup.finishedAt?.toISOString() ?? null, ok: cleanup.ok, summary: cleanup.summary, error: cleanup.error } : null,
      leagues: leaguesRun ? { finishedAt: leaguesRun.finishedAt?.toISOString() ?? null, ok: leaguesRun.ok, summary: leaguesRun.summary, error: leaguesRun.error } : null,
    };
  }
}

/**
 * Prices from every bookmaker that covers the match. Each market is taken whole from one bookmaker:
 * the preferred one when it has it, otherwise the bookmaker offering the most markets, so smaller
 * leagues that the preferred bookmaker skips still get odds.
 */
export function mergeBookmakers(books: AfOddsItem['bookmakers'], preferred: number): ParsedMarket[] {
  const parsed = books.map((b) => ({ id: b.id, markets: parseMarkets(b.bets) }));
  parsed.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred) || b.markets.length - a.markets.length);
  const out = new Map<string, ParsedMarket>();
  for (const b of parsed) for (const m of b.markets) if (!out.has(m.key)) out.set(m.key, m);
  return [...out.values()];
}

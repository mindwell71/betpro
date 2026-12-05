import { Inject, Injectable } from '@nestjs/common';
import {
  alias,
  and,
  asc,
  competitions,
  count,
  desc,
  eq,
  events,
  gte,
  inArray,
  lt,
  markets,
  or,
  selections,
  sports,
  sql,
  teams,
  type DbHandle,
} from '@betpro/db';
import { buildCombinedTables, decidedByScore, type FormItem, type HeadToHeadItem, type MatchEventItem, type MatchStat, type StandingGroup, isStaffMarket, isLiveStaffMarket, liveLock, selectionLock, type Competition, type MatchDetail, type MatchListQuery, type MatchSummary, type Market, type Sport } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { SettingsService } from '../settings/settings.module';

/** Events whose kickoff is older than this are no longer listed as "upcoming". */
const UPCOMING_GRACE_MS = 5 * 60 * 1000;

/** Midnight Zimbabwe time (CAT = UTC+2, no daylight saving) `offset` days from today. */
export function catDayStart(offset: number, now = Date.now()): Date {
  const cat = new Date(now + 2 * 3_600_000);
  return new Date(Date.UTC(cat.getUTCFullYear(), cat.getUTCMonth(), cat.getUTCDate() + offset) - 2 * 3_600_000);
}

@Injectable()
export class SportsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** Live events (not frozen), plus scheduled events that have not (or only just) kicked off. */
  private openEventFilter() {
    return or(this.liveFilter(), this.upcomingFilter());
  }

  /** Live matches, except ones frozen by the clean-up job (no data for hours). */
  private liveFilter() {
    return and(eq(events.status, 'live'), sql`${events.providerStatus} is distinct from 'FROZEN'`, this.hasOdds(false));
  }

  /**
   * Whether a match has prices. Before kick-off a market must be open; in play a market may be locked
   * for a moment (shown with a padlock) but must exist. Live matches are only listed with prices.
   */
  private hasOdds(openOnly: boolean) {
    return sql`exists (select 1 from ${markets} m join ${selections} s on s.market_id = m.id where m.event_id = ${events.id}${openOnly ? sql` and m.open and s.open` : sql``})`;
  }

  /**
   * Fixtures of the next API_FOOTBALL_DAYS_AHEAD days that have odds. A match is never shown without
   * prices: it appears as soon as its odds arrive (the worker keeps asking for them).
   */
  private upcomingFilter() {
    const until = new Date(Date.now() + (this.config.API_FOOTBALL_DAYS_AHEAD + 1) * 86_400_000);
    return and(eq(events.status, 'scheduled'), gte(events.startsAt, new Date(Date.now() - UPCOMING_GRACE_MS)), lt(events.startsAt, until), this.hasOdds(true));
  }

  async listSports(): Promise<Sport[]> {
    const rows = await this.db
      .select({
        id: sports.id,
        slug: sports.slug,
        name: sports.name,
        icon: sports.icon,
        sortOrder: sports.sortOrder,
        eventCount: sql<number>`count(${events.id})::int`,
      })
      .from(sports)
      .leftJoin(events, and(eq(events.sportId, sports.id), this.openEventFilter()))
      .where(eq(sports.active, true))
      .groupBy(sports.id)
      .orderBy(asc(sports.sortOrder), asc(sports.name));
    return rows;
  }

  async listCompetitions(sportSlug?: string): Promise<Competition[]> {
    const rows = await this.db
      .select({
        id: competitions.id,
        name: competitions.name,
        sportSlug: sports.slug,
        countryCode: competitions.countryCode,
        countryName: competitions.countryName,
        logoUrl: competitions.logoUrl,
        countryFlagUrl: competitions.countryFlagUrl,
        top: competitions.top,
        eventCount: sql<number>`count(${events.id})::int`,
      })
      .from(competitions)
      .innerJoin(sports, eq(sports.id, competitions.sportId))
      .innerJoin(events, and(eq(events.competitionId, competitions.id), this.openEventFilter()))
      .where(and(eq(competitions.active, true), sportSlug ? eq(sports.slug, sportSlug) : undefined))
      .groupBy(competitions.id, sports.slug)
      .orderBy(sql`${competitions.top} desc`, asc(competitions.topOrder), asc(competitions.countryName), asc(competitions.name));
    return rows;
  }

  private matchRows() {
    const home = alias(teams, 'home');
    const away = alias(teams, 'away');
    return this.db
      .select({
        id: events.id,
        startsAt: events.startsAt,
        status: events.status,
        providerStatus: events.providerStatus,
        homeScore: events.homeScore,
        awayScore: events.awayScore,
        featured: events.featured,
        elapsedMinutes: events.elapsedMinutes,
        liveOddsUpdatedAt: events.liveOddsUpdatedAt,
        scoreChangedAt: events.scoreChangedAt,
        redCardAt: events.redCardAt,
        sportSlug: sports.slug,
        sportName: sports.name,
        sportIcon: sports.icon,
        competitionId: competitions.id,
        competitionName: competitions.name,
        countryName: competitions.countryName,
        homeName: home.name,
        homeLogo: home.logoUrl,
        awayName: away.name,
        awayLogo: away.logoUrl,
      })
      .from(events)
      .innerJoin(sports, eq(sports.id, events.sportId))
      .innerJoin(competitions, eq(competitions.id, events.competitionId))
      .innerJoin(home, eq(home.id, events.homeTeamId))
      .innerJoin(away, eq(away.id, events.awayTeamId));
  }

  /** Matches whose team, league or country name contains the text typed (any letter case). */
  private nameMatches(text: string) {
    const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return sql`(home.name ilike ${like} or away.name ilike ${like} or ${competitions.name} ilike ${like} or ${competitions.countryName} ilike ${like})`;
  }

  /** Markets with their selections for some events (open and closed; filtered per event below). */
  private async marketRows(eventIds: number[], mainOnly: boolean) {
    return this.db
      .select({
        marketId: markets.id,
        eventId: markets.eventId,
        key: markets.key,
        marketName: markets.name,
        isMain: markets.isMain,
        marketOpen: markets.open,
        selectionId: selections.id,
        label: selections.label,
        selectionName: selections.name,
        odds: selections.odds,
        selectionOpen: selections.open,
      })
      .from(markets)
      .innerJoin(selections, eq(selections.marketId, markets.id))
      .where(and(inArray(markets.eventId, eventIds), mainOnly ? eq(markets.isMain, true) : undefined))
      .orderBy(sql`${markets.isMain} desc`, asc(markets.id), asc(selections.sortOrder), asc(selections.id));
  }

  /**
   * What a player may see for one event:
   * - before kick-off: open markets and selections only;
   * - live: markets already decided by the score disappear; the rest are shown, with a padlock
   *   (locked) when the market is suspended or live prices can't be used right now.
   */
  private buildMarkets(
    ev: { status: string; providerStatus: string | null; elapsedMinutes: number | null; liveOddsUpdatedAt: Date | null; scoreChangedAt: Date | null; redCardAt?: Date | null; homeScore: number | null; awayScore: number | null },
    rows: Awaited<ReturnType<SportsService['marketRows']>>,
  ): { markets: Market[]; locked: boolean } {
    const live = ev.status === 'live';
    const lock = liveLock(ev, this.settings.betting);
    const byMarket = new Map<number, Market>();
    for (const r of rows) {
      if (live ? decidedByScore(r.key, ev.homeScore, ev.awayScore) || (isStaffMarket(r.key) && !isLiveStaffMarket(r.key)) : !r.marketOpen || !r.selectionOpen) continue;
      let m = byMarket.get(r.marketId);
      if (!m) byMarket.set(r.marketId, (m = { id: r.marketId, key: r.key, name: r.marketName, selections: [] }));
      m.selections.push({
        id: r.selectionId,
        label: r.label,
        name: r.selectionName,
        odds: Number(r.odds),
        ...(live
          ? {
              locked:
                Boolean(lock) ||
                !r.marketOpen ||
                !r.selectionOpen ||
                // The leading team's options while it leads by a big margin; very low prices.
                selectionLock(r.key, r.label, Number(r.odds), { home: ev.homeScore, away: ev.awayScore }, this.settings.betting) !== null,
            }
          : {}),
      });
    }
    return { markets: [...byMarket.values()].filter((m) => m.selections.length > 0), locked: live && Boolean(lock) };
  }

  private summary(r: Awaited<ReturnType<SportsService['matchRows']>>[number]) {
    return {
      id: r.id,
      sport: { slug: r.sportSlug, name: r.sportName, icon: r.sportIcon },
      competition: { id: r.competitionId, name: r.competitionName, countryName: r.countryName },
      home: { name: r.homeName, logoUrl: r.homeLogo },
      away: { name: r.awayName, logoUrl: r.awayLogo },
      startsAt: r.startsAt.toISOString(),
      status: r.status,
      score: r.homeScore !== null && r.awayScore !== null ? { home: r.homeScore, away: r.awayScore } : null,
      featured: r.featured,
      minute: r.status === 'live' ? r.elapsedMinutes : null,
    };
  }

  async listMatches(q: MatchListQuery): Promise<MatchSummary[]> {
    const statusFilter =
      q.status === 'live'
        ? this.liveFilter()
        : q.status === 'upcoming'
          ? this.upcomingFilter()
          : this.openEventFilter();

    const rows = await this.matchRows()
      .where(
        and(
          statusFilter,
          eq(sports.active, true),
          q.sport ? eq(sports.slug, q.sport) : undefined,
          // "Top matches": matches staff featured plus every match in a league marked as a top league.
          q.featured === true ? or(eq(events.featured, true), eq(competitions.top, true)) : q.featured === false ? and(eq(events.featured, false), eq(competitions.top, false)) : undefined,
          q.competitionId ? eq(events.competitionId, q.competitionId) : undefined,
          q.competitions?.length ? inArray(events.competitionId, q.competitions) : undefined,
          q.q ? this.nameMatches(q.q) : undefined,
          q.day !== undefined ? and(gte(events.startsAt, catDayStart(q.day)), lt(events.startsAt, catDayStart(q.day + 1))) : undefined,
        ),
      )
      .orderBy(
        // Live first, then matches you can bet on now (priced) before those still waiting for odds;
        // then soonest kick-off, or (by league) top leagues first, grouped by league.
        sql`case when ${events.status} = 'live' then 0 else 1 end`,
        // Among live matches, top events (featured or in a top league) come first, in top-league order.
        sql`case when ${events.status} = 'live' and (${events.featured} or ${competitions.top}) then 0 else 1 end`,
        sql`case when ${events.status} = 'live' and ${competitions.top} then ${competitions.topOrder} end asc nulls last`,
        sql`case when ${this.hasOdds(true)} then 0 else 1 end`,
        ...(q.sort === 'league' ? [sql`${competitions.top} desc`, asc(competitions.topOrder), asc(competitions.countryName), asc(competitions.name)] : []),
        asc(events.startsAt),
        asc(events.id),
      )
      .limit(q.limit)
      .offset(q.offset);

    if (rows.length === 0) return [];
    const all = await this.marketRows(rows.map((r) => r.id), false);
    const byEvent = new Map<number, typeof all>();
    for (const m of all) {
      const list = byEvent.get(m.eventId) ?? [];
      list.push(m);
      byEvent.set(m.eventId, list);
    }
    return rows.map((r) => {
      const { markets: ms } = this.buildMarkets(r, byEvent.get(r.id) ?? []);
      const mainRow = (byEvent.get(r.id) ?? []).find((m) => m.isMain);
      // The quick market buttons show another market in the list (only when the match has it open).
      const main = q.market && q.market !== '1x2' ? (ms.find((m) => m.key === q.market) ?? null) : mainRow ? (ms.find((m) => m.id === mainRow.marketId) ?? null) : null;
      return { ...this.summary(r), mainMarket: main, extraMarkets: ms.length - (main ? 1 : 0) };
    });
  }

  /** One match with every market players may see (for the match page). */
  async getMatch(id: number): Promise<MatchDetail | null> {
    const [r] = await this.matchRows().where(and(eq(events.id, id), eq(sports.active, true), eq(competitions.active, true)));
    if (!r) return null;
    const open = r.status === 'live' || (r.status === 'scheduled' && r.startsAt.getTime() > Date.now() - UPCOMING_GRACE_MS);
    const built = open ? this.buildMarkets(r, await this.marketRows([r.id], false)) : { markets: [], locked: false };
    const summary = this.summary(r);
    // Ready-made COMBINED tables, before kick-off only (priced again when the ticket is placed).
    const b = this.settings.betting;
    const combinedTables =
      open && r.status === 'scheduled' && b.combinedEnabled && b.bettingEnabled ? buildCombinedTables(built.markets, b.combinedMarginBp, { home: summary.home.name, away: summary.away.name }) : [];
    return { ...summary, ...built, combinedTables, info: await this.matchInfo(id) };
  }

  /** Goals, cards, statistics, the league table (the group with either team) and the stadium. */
  private async matchInfo(id: number): Promise<NonNullable<MatchDetail['info']>> {
    const home = alias(teams, 'home');
    const away = alias(teams, 'away');
    const [r] = await this.db
      .select({
        events: events.matchEvents,
        stats: events.matchStats,
        standings: competitions.standings,
        homeId: home.externalId,
        awayId: away.externalId,
        venueName: home.venueName,
        venueCity: home.venueCity,
        headToHead: events.headToHead,
        homeTeamId: events.homeTeamId,
        awayTeamId: events.awayTeamId,
      })
      .from(events)
      .innerJoin(competitions, eq(competitions.id, events.competitionId))
      .innerJoin(home, eq(home.id, events.homeTeamId))
      .innerJoin(away, eq(away.id, events.awayTeamId))
      .where(eq(events.id, id));
    const teamIds = [r?.homeId, r?.awayId].filter((v): v is string => Boolean(v));
    const groups = (Array.isArray(r?.standings) ? r.standings : []) as StandingGroup[];
    const table = groups.find((g) => g.rows?.some((row) => teamIds.includes(row.teamId))) ?? null;
    return {
      events: (Array.isArray(r?.events) ? r.events : []) as MatchEventItem[],
      stats: (Array.isArray(r?.stats) ? r.stats : []) as MatchStat[],
      table,
      teamIds,
      venue: r?.venueName ? (r.venueCity ? `${r.venueName}, ${r.venueCity}` : r.venueName) : null,
      headToHead: (Array.isArray(r?.headToHead) ? r.headToHead : []) as HeadToHeadItem[],
      form: r ? { home: await this.recentForm(r.homeTeamId, id), away: await this.recentForm(r.awayTeamId, id) } : { home: [], away: [] },
    };
  }

  /** A team's last 5 finished matches in our own catalogue, newest first (no API request). */
  private async recentForm(teamId: number, exceptEventId: number): Promise<FormItem[]> {
    const home = alias(teams, 'form_home');
    const away = alias(teams, 'form_away');
    const rows = await this.db
      .select({ startsAt: events.startsAt, homeTeamId: events.homeTeamId, homeScore: events.homeScore, awayScore: events.awayScore, homeName: home.name, awayName: away.name })
      .from(events)
      .innerJoin(home, eq(home.id, events.homeTeamId))
      .innerJoin(away, eq(away.id, events.awayTeamId))
      .where(
        and(
          eq(events.status, 'finished'),
          or(eq(events.homeTeamId, teamId), eq(events.awayTeamId, teamId)),
          sql`${events.id} <> ${exceptEventId}`,
          sql`${events.homeScore} is not null and ${events.awayScore} is not null`,
        ),
      )
      .orderBy(desc(events.startsAt))
      .limit(5);
    return rows.map((m) => {
      const atHome = m.homeTeamId === teamId;
      const gf = atHome ? m.homeScore! : m.awayScore!;
      const ga = atHome ? m.awayScore! : m.homeScore!;
      return { date: m.startsAt.toISOString(), opponent: atHome ? m.awayName : m.homeName, venue: atHome ? 'H' : 'A', goalsFor: gf, goalsAgainst: ga, result: gf > ga ? 'W' : gf < ga ? 'L' : 'D' };
    });
  }
}

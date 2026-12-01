import { Inject, Injectable } from '@nestjs/common';
import {
  alias,
  and,
  asc,
  competitions,
  count,
  eq,
  events,
  gte,
  inArray,
  markets,
  or,
  selections,
  sports,
  sql,
  teams,
  type DbHandle,
} from '@betpro/db';
import type { Competition, MatchListQuery, MatchSummary, Market, Sport } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { SettingsService } from '../settings/settings.module';

/** Events whose kickoff is older than this are no longer listed as "upcoming". */
const UPCOMING_GRACE_MS = 5 * 60 * 1000;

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

  /** Live events, plus scheduled events that have not (or only just) kicked off. */
  private openEventFilter() {
    return or(eq(events.status, 'live'), this.upcomingFilter());
  }

  private upcomingFilter() {
    return and(eq(events.status, 'scheduled'), gte(events.startsAt, new Date(Date.now() - UPCOMING_GRACE_MS)));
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
        eventCount: sql<number>`count(${events.id})::int`,
      })
      .from(competitions)
      .innerJoin(sports, eq(sports.id, competitions.sportId))
      .innerJoin(events, and(eq(events.competitionId, competitions.id), this.openEventFilter()))
      .where(and(eq(competitions.active, true), sportSlug ? eq(sports.slug, sportSlug) : undefined))
      .groupBy(competitions.id, sports.slug)
      .orderBy(asc(competitions.countryName), asc(competitions.name));
    return rows;
  }

  async listMatches(q: MatchListQuery): Promise<MatchSummary[]> {
    const home = alias(teams, 'home');
    const away = alias(teams, 'away');

    const statusFilter =
      q.status === 'live'
        ? eq(events.status, 'live')
        : q.status === 'upcoming'
          ? this.upcomingFilter()
          : this.openEventFilter();

    const rows = await this.db
      .select({
        id: events.id,
        startsAt: events.startsAt,
        status: events.status,
        homeScore: events.homeScore,
        awayScore: events.awayScore,
        featured: events.featured,
        elapsedMinutes: events.elapsedMinutes,
        liveOddsUpdatedAt: events.liveOddsUpdatedAt,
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
      .innerJoin(away, eq(away.id, events.awayTeamId))
      .where(
        and(
          statusFilter,
          eq(sports.active, true),
          q.sport ? eq(sports.slug, q.sport) : undefined,
          q.featured !== undefined ? eq(events.featured, q.featured) : undefined,
          q.competitionId ? eq(events.competitionId, q.competitionId) : undefined,
        ),
      )
      // Live first, then soonest kickoff.
      .orderBy(sql`case when ${events.status} = 'live' then 0 else 1 end`, asc(events.startsAt), asc(events.id))
      .limit(q.limit);

    if (rows.length === 0) return [];
    const eventIds = rows.map((r) => r.id);

    const [mainRows, countRows] = await Promise.all([
      this.db
        .select({
          marketId: markets.id,
          eventId: markets.eventId,
          key: markets.key,
          marketName: markets.name,
          selectionId: selections.id,
          label: selections.label,
          selectionName: selections.name,
          odds: selections.odds,
        })
        .from(markets)
        .innerJoin(selections, and(eq(selections.marketId, markets.id), eq(selections.open, true)))
        .where(and(inArray(markets.eventId, eventIds), eq(markets.isMain, true), eq(markets.open, true)))
        .orderBy(asc(markets.id), asc(selections.sortOrder), asc(selections.id)),
      this.db
        .select({ eventId: markets.eventId, n: count() })
        .from(markets)
        .where(and(inArray(markets.eventId, eventIds), eq(markets.open, true)))
        .groupBy(markets.eventId),
    ]);

    const mainByEvent = new Map<number, Market>();
    for (const r of mainRows) {
      let m = mainByEvent.get(r.eventId);
      if (!m) {
        m = { id: r.marketId, key: r.key, name: r.marketName, selections: [] };
        mainByEvent.set(r.eventId, m);
      }
      if (m.id === r.marketId) {
        m.selections.push({ id: r.selectionId, label: r.label, name: r.selectionName, odds: Number(r.odds) });
      }
    }
    const marketCount = new Map(countRows.map((r) => [r.eventId, Number(r.n)]));

    const maxAge = this.settings.betting.liveOddsMaxAgeSeconds * 1000;
    return rows.map((r) => {
      // Live matches only show prices that are fresh and actually bettable; otherwise "suspended".
      const liveFresh = r.status !== 'live' || (this.settings.betting.liveBettingEnabled && r.liveOddsUpdatedAt !== null && Date.now() - r.liveOddsUpdatedAt.getTime() <= maxAge);
      const main = liveFresh ? (mainByEvent.get(r.id) ?? null) : null;
      const total = marketCount.get(r.id) ?? 0;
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
        mainMarket: main,
        extraMarkets: Math.max(0, total - (main ? 1 : 0)),
      };
    });
  }
}

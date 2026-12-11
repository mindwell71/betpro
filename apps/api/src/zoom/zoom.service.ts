import { createHash, createHmac, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, appSettings, asc, desc, eq, inArray, isNull, lte, sql, users, zoomBetLegs, zoomBets, zoomLeagues, zoomMatches, zoomRounds, zoomTeams, type DbHandle } from '@betpro/db';
import {
  expectedGoals,
  formatUsd,
  isZoomPick,
  seasonFixtures,
  simulateZoomMatch,
  ZOOM_LEAGUES,
  ZOOM_ROUNDS,
  zoomMarket,
  zoomOdds,
  zoomPickWins,
  zoomScoreAt,
  zoomTable,
  type ZoomEvent,
} from '@betpro/shared';
import { DB } from '../db/db.module';
import { SettingsService } from '../settings/settings.module';
import { WalletService } from '../wallet/wallet.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CommissionService } from '../agents/commission.service';
import { BonusService } from '../wallet/bonus.service';
import { FraudService } from '../fraud/fraud.service';

/** Zoom Football settings staff can change. They apply to rounds scheduled from then on. */
export interface ZoomSettings {
  /** Off: no new rounds are scheduled (rounds already scheduled still play and are settled). */
  enabled: boolean;
  /** How long the 90 minutes of play last in real time (each half is half of it). */
  matchSeconds: number;
  /** Real-time pause between the halves (0 = none). */
  halftimeSeconds: number;
  /** Pause between one round's full time and the next round's kick-off. */
  breakSeconds: number;
  /** House margin on the odds, in basis points (800 = 8%). */
  marginBp: number;
  /** Betting on a round closes this many seconds before kick-off. */
  closeSeconds: number;
  /** How many rounds are scheduled ahead (so players can bet on the next round of every league). */
  roundsAhead: number;
  /** Most matches on one bet slip. */
  maxLegs: number;
  /** Leagues paused for this product (no new rounds). */
  pausedLeagueIds: number[];
}

/** Two products on the same teams: Zoom Football and Virtual Soccer, each with its own competitions. */
export const ZOOM_PRODUCTS = ['zoom', 'virtual'] as const;
export type ZoomProduct = (typeof ZOOM_PRODUCTS)[number];
export const PRODUCT_NAMES: Record<ZoomProduct, string> = { zoom: 'Zoom Football', virtual: 'Virtual Soccer' };

export const ZOOM_DEFAULTS: ZoomSettings = { enabled: true, matchSeconds: 1800, halftimeSeconds: 0, breakSeconds: 60, marginBp: 800, closeSeconds: 5, roundsAhead: 6, maxLegs: 10, pausedLeagueIds: [] };
/** Zoom Football: 30 minutes (two 15-minute halves). Virtual Soccer: 1.5 minutes per half. */
export const VIRTUAL_DEFAULTS: ZoomSettings = { ...ZOOM_DEFAULTS, matchSeconds: 180, halftimeSeconds: 0 };
const DEFAULTS: Record<ZoomProduct, ZoomSettings> = { zoom: ZOOM_DEFAULTS, virtual: VIRTUAL_DEFAULTS };
const SETTINGS_KEY: Record<ZoomProduct, string> = { zoom: 'zoomFootball', virtual: 'virtualSoccer' };

type MatchRow = typeof zoomMatches.$inferSelect;
type RoundRow = typeof zoomRounds.$inferSelect;

/** Random numbers derived from the match's secret seed (HMAC-SHA256 in counter mode). */
function seededRandom(seed: string) {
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

/** Same teams order every season would be dull: each season the fixture list is shuffled (deterministically). */
function seasonOrder(leagueId: number, season: number, n: number) {
  const order = Array.from({ length: n }, (_, i) => i);
  let h = createHash('sha256').update(`zoom-season:${leagueId}:${season}`).digest();
  let k = 0;
  for (let i = n - 1; i > 0; i--) {
    if (k + 4 > h.length) {
      h = createHash('sha256').update(h).digest();
      k = 0;
    }
    const j = h.readUInt32BE(k) % (i + 1);
    k += 4;
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/** Exact payout: stake × every leg's odds, rounded down to the cent. */
function payoutOf(stakeCents: number, oddsMilli: number[]) {
  let num = BigInt(stakeCents);
  let den = 1n;
  for (const o of oddsMilli) {
    num *= BigInt(o);
    den *= 1000n;
  }
  return Number(num / den);
}

/**
 * Zoom Football: five virtual leagues taking turns around the clock. The worker calls `tick()`
 * every few seconds: it keeps the next rounds scheduled (each round's results are generated and
 * locked when it is scheduled) and settles bets on rounds that have reached full time.
 */
@Injectable()
export class ZoomService {
  private readonly logger = new Logger('ZoomFootball');
  private settingsCache = new Map<ZoomProduct, ZoomSettings>();
  private overviewCache = new Map<ZoomProduct, { at: number; data: unknown }>();

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(CommissionService) private readonly commission: CommissionService,
    @Inject(FraudService) private readonly fraud: FraudService,
    @Inject(BonusService) private readonly bonus: BonusService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /* ---------------- settings ---------------- */

  async config(product: ZoomProduct = 'zoom'): Promise<ZoomSettings> {
    const cached = this.settingsCache.get(product);
    if (cached) return cached;
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, SETTINGS_KEY[product]));
    const cfg = { ...DEFAULTS[product], ...((row?.value as Partial<ZoomSettings>) ?? {}) };
    this.settingsCache.set(product, cfg);
    return cfg;
  }

  async saveConfig(patch: Partial<ZoomSettings>, adminId: number, product: ZoomProduct = 'zoom') {
    const next = { ...(await this.config(product)), ...patch };
    await this.db
      .insert(appSettings)
      .values({ key: SETTINGS_KEY[product], value: next, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: next, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.settingsCache.set(product, next);
    return next;
  }

  /** Forget cached settings and pages (tests). */
  resetCaches() {
    this.settingsCache.clear();
    this.overviewCache.clear();
  }

  /* ---------------- leagues and teams ---------------- */

  /** Creates the five leagues and their teams the first time (later runs leave staff changes alone). */
  async ensureLeagues() {
    const existing = await this.db.select({ slug: zoomLeagues.slug }).from(zoomLeagues);
    if (existing.length >= ZOOM_LEAGUES.length) return;
    const have = new Set(existing.map((e) => e.slug));
    for (const [i, l] of ZOOM_LEAGUES.entries()) {
      if (have.has(l.slug)) continue;
      await this.db.transaction(async (tx) => {
        const [league] = await tx.insert(zoomLeagues).values({ slug: l.slug, name: l.name, country: l.country, sort: i }).onConflictDoNothing().returning();
        if (!league) return;
        await tx.insert(zoomTeams).values(l.teams.map((t, position) => ({ leagueId: league.id, position, name: t.name, short: t.short, rating: t.rating })));
      });
    }
  }

  /* ---------------- scheduling ---------------- */

  /** Keeps `roundsAhead` rounds scheduled after now, taking the leagues in turn. Safe to run often and from several processes. */
  async schedule(now = new Date(), product: ZoomProduct = 'zoom') {
    const cfg = await this.config(product);
    if (!cfg.enabled) return 0;
    await this.ensureLeagues();
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`zoom_schedule:${product}`}))`);
      const paused = new Set(cfg.pausedLeagueIds ?? []);
      const leagues = (await tx.select().from(zoomLeagues).where(eq(zoomLeagues.active, true)).orderBy(asc(zoomLeagues.sort), asc(zoomLeagues.id))).filter((l) => !paused.has(l.id));
      if (leagues.length === 0) return 0;
      const [{ ahead }] = (await tx.execute<{ ahead: string }>(sql`select count(*) as ahead from zoom_rounds where product = ${product} and kickoff_at > ${now.toISOString()}`)) as unknown as [{ ahead: string }];
      let need = cfg.roundsAhead - Number(ahead);
      let made = 0;
      while (need-- > 0) {
        const [last] = await tx.select().from(zoomRounds).where(eq(zoomRounds.product, product)).orderBy(desc(zoomRounds.kickoffAt), desc(zoomRounds.id)).limit(1);
        // The next league after the last one scheduled.
        const idx = last ? leagues.findIndex((l) => l.id === last.leagueId) : -1;
        const league = leagues[(idx + 1) % leagues.length]!;
        const earliest = now.getTime() + Math.max(30, cfg.closeSeconds + 20) * 1000;
        const kickoff = new Date(Math.max(earliest, last ? last.endsAt.getTime() + cfg.breakSeconds * 1000 : 0));
        await this.scheduleRound(tx as unknown as DbHandle['db'], league.id, kickoff, cfg, product);
        made++;
      }
      return made;
    });
  }

  /** The league's next round (a new season after round 38), with its 10 matches fixed for good. */
  private async scheduleRound(tx: DbHandle['db'], leagueId: number, kickoff: Date, cfg: ZoomSettings, product: ZoomProduct) {
    const [last] = await tx.select().from(zoomRounds).where(and(eq(zoomRounds.product, product), eq(zoomRounds.leagueId, leagueId))).orderBy(desc(zoomRounds.season), desc(zoomRounds.round)).limit(1);
    const season = !last ? 1 : last.round >= ZOOM_ROUNDS ? last.season + 1 : last.season;
    const round = !last || last.round >= ZOOM_ROUNDS ? 1 : last.round + 1;
    const teams = await tx.select().from(zoomTeams).where(eq(zoomTeams.leagueId, leagueId)).orderBy(asc(zoomTeams.position));
    if (teams.length !== 20) throw new Error(`League ${leagueId} must have 20 teams`);
    const order = seasonOrder(product === 'zoom' ? leagueId : leagueId + 1000, season, teams.length);
    const fixtures = seasonFixtures(teams.length)[round - 1]!;
    const [r] = await tx
      .insert(zoomRounds)
      .values({ product, leagueId, season, round, kickoffAt: kickoff, halftimeSeconds: cfg.halftimeSeconds ?? 0, endsAt: new Date(kickoff.getTime() + (cfg.matchSeconds + (cfg.halftimeSeconds ?? 0)) * 1000) })
      .returning();
    const rows = fixtures.map(([h, a]) => {
      const home = teams[order[h]!]!;
      const away = teams[order[a]!]!;
      const xg = expectedGoals(home.rating, away.rating);
      const seed = randomBytes(32).toString('hex');
      const sim = simulateZoomMatch(xg.home, xg.away, seededRandom(seed));
      return {
        roundId: r!.id,
        homeTeamId: home.id,
        awayTeamId: away.id,
        homeRating: home.rating,
        awayRating: away.rating,
        odds: zoomOdds(xg.home, xg.away, cfg.marginBp),
        seed,
        seedHash: createHash('sha256').update(seed).digest('hex'),
        homeGoals: sim.homeGoals,
        awayGoals: sim.awayGoals,
        htHome: sim.htHome,
        htAway: sim.htAway,
        firstGoal: sim.firstGoal,
        events: sim.events,
      };
    });
    await tx.insert(zoomMatches).values(rows);
    return r!;
  }

  /** Worker job: schedule ahead, then settle finished rounds. */
  async tick(now = new Date()) {
    let scheduled = 0;
    for (const product of ZOOM_PRODUCTS) {
      scheduled += await this.schedule(now, product).catch((e) => {
        this.logger.error(`${PRODUCT_NAMES[product]} scheduling failed: ${(e as Error).message}`);
        return 0;
      });
    }
    const settled = await this.settleDue(now);
    if (scheduled || settled.bets) this.overviewCache.clear();
    return { scheduled, ...settled };
  }

  /* ---------------- what players may see ---------------- */

  /** The minute shown for a round at `now`: 0 before kick-off, 90 at full time. */
  /** Real time → match minute: first half 1–45, then (after any half-time pause) 46–90. */
  private minute(r: Pick<RoundRow, 'kickoffAt' | 'endsAt' | 'halftimeSeconds'>, now: Date) {
    const ht = (r.halftimeSeconds ?? 0) * 1000;
    const half = (r.endsAt.getTime() - r.kickoffAt.getTime() - ht) / 2;
    const t = now.getTime() - r.kickoffAt.getTime();
    if (t <= 0) return 0;
    if (t < half) return Math.max(1, Math.floor((t / half) * 45));
    if (t < half + ht) return 45;
    return Math.min(90, 45 + Math.floor(((t - half - ht) / half) * 45));
  }

  private phase(r: Pick<RoundRow, 'kickoffAt' | 'endsAt' | 'halftimeSeconds'>, now: Date): 'first' | 'halftime' | 'second' | null {
    const ht = (r.halftimeSeconds ?? 0) * 1000;
    const half = (r.endsAt.getTime() - r.kickoffAt.getTime() - ht) / 2;
    const t = now.getTime() - r.kickoffAt.getTime();
    if (t <= 0 || now >= r.endsAt) return null;
    return t < half ? 'first' : t < half + ht ? 'halftime' : 'second';
  }

  private status(r: Pick<RoundRow, 'kickoffAt' | 'endsAt'>, now: Date): 'upcoming' | 'live' | 'finished' {
    return now < r.kickoffAt ? 'upcoming' : now < r.endsAt ? 'live' : 'finished';
  }

  /**
   * A match as players see it. Nothing about the result leaves the server before kick-off; during
   * the match only events up to the current minute; after full time everything, with the seed.
   */
  private matchView(m: MatchRow, r: RoundRow, teams: Map<number, { name: string; short: string }>, now: Date, full = false) {
    const status = this.status(r, now);
    const minute = this.minute(r, now);
    const events = status === 'upcoming' ? [] : (m.events as ZoomEvent[]).filter((e) => e.minute <= minute);
    const score = status === 'upcoming' ? null : zoomScoreAt(m.events as ZoomEvent[], minute);
    const odds = m.odds as Record<string, Record<string, number>>;
    return {
      id: m.id,
      roundId: r.id,
      home: { id: m.homeTeamId, ...teams.get(m.homeTeamId)! },
      away: { id: m.awayTeamId, ...teams.get(m.awayTeamId)! },
      status,
      minute,
      score,
      halfTime: status === 'finished' || minute > 45 ? { home: m.htHome, away: m.htAway } : null,
      events,
      odds: full ? odds : { '1x2': odds['1x2'], 'ou2.5': odds['ou2.5'], btts: odds.btts },
      seedHash: m.seedHash,
      seed: status === 'finished' ? m.seed : null,
    };
  }

  private async teamMap(ids?: number[]) {
    const rows = await this.db.select({ id: zoomTeams.id, name: zoomTeams.name, short: zoomTeams.short }).from(zoomTeams).where(ids && ids.length ? inArray(zoomTeams.id, ids) : undefined);
    return new Map(rows.map((t) => [t.id, { name: t.name, short: t.short }]));
  }

  private roundView(r: RoundRow, matches: MatchRow[], teams: Map<number, { name: string; short: string }>, league: { id: number; slug: string; name: string }, now: Date, closeSeconds: number) {
    const status = this.status(r, now);
    return {
      id: r.id,
      league,
      season: r.season,
      round: r.round,
      kickoffAt: r.kickoffAt.toISOString(),
      endsAt: r.endsAt.toISOString(),
      status,
      minute: this.minute(r, now),
      phase: this.phase(r, now),
      halftimeSeconds: r.halftimeSeconds,
      bettingOpen: status === 'upcoming' && r.kickoffAt.getTime() - now.getTime() > closeSeconds * 1000,
      matches: matches.map((m) => this.matchView(m, r, teams, now)),
    };
  }

  /** The Zoom Football home: what is live now, the next rounds (with odds) and the latest results. */
  async overview(now = new Date(), product: ZoomProduct = 'zoom') {
    const cached = this.overviewCache.get(product);
    if (cached && Date.now() - cached.at < 1500) return cached.data;
    const cfg = await this.config(product);
    const leagues = await this.db.select().from(zoomLeagues).orderBy(asc(zoomLeagues.sort), asc(zoomLeagues.id));
    const byId = new Map(leagues.map((l) => [l.id, { id: l.id, slug: l.slug, name: l.name }]));
    const iso = now.toISOString();
    const rounds = [
      ...(await this.db.select().from(zoomRounds).where(and(eq(zoomRounds.product, product), sql`${zoomRounds.endsAt} > ${iso}`)).orderBy(asc(zoomRounds.kickoffAt)).limit(12)),
      ...(await this.db.select().from(zoomRounds).where(and(eq(zoomRounds.product, product), sql`${zoomRounds.endsAt} <= ${iso}`)).orderBy(desc(zoomRounds.endsAt)).limit(5)),
    ];
    const matches = rounds.length ? await this.db.select().from(zoomMatches).where(inArray(zoomMatches.roundId, rounds.map((r) => r.id))).orderBy(asc(zoomMatches.id)) : [];
    const teams = await this.teamMap([...new Set(matches.flatMap((m) => [m.homeTeamId, m.awayTeamId]))]);
    const views = rounds.map((r) => this.roundView(r, matches.filter((m) => m.roundId === r.id), teams, byId.get(r.leagueId)!, now, cfg.closeSeconds));
    const paused = new Set(cfg.pausedLeagueIds ?? []);
    const data = {
      serverTime: iso,
      product,
      name: PRODUCT_NAMES[product],
      enabled: cfg.enabled,
      leagues: leagues.map((l) => ({ id: l.id, slug: l.slug, name: l.name, country: l.country, active: l.active && !paused.has(l.id) })),
      live: views.filter((v) => v.status === 'live'),
      upcoming: views.filter((v) => v.status === 'upcoming'),
      results: views.filter((v) => v.status === 'finished'),
    };
    this.overviewCache.set(product, { at: Date.now(), data });
    return data;
  }

  /** One league: its table for the season being played, recent results and next round. */
  async league(slug: string, now = new Date(), product: ZoomProduct = 'zoom') {
    const [league] = await this.db.select().from(zoomLeagues).where(eq(zoomLeagues.slug, slug));
    if (!league) throw new NotFoundException({ message: 'League not found', reason: 'not_found' });
    const iso = now.toISOString();
    const [latest] = await this.db
      .select()
      .from(zoomRounds)
      .where(and(eq(zoomRounds.product, product), eq(zoomRounds.leagueId, league.id), sql`${zoomRounds.kickoffAt} <= ${iso}`))
      .orderBy(desc(zoomRounds.kickoffAt))
      .limit(1);
    const season = latest?.season ?? 1;
    const teams = await this.db.select().from(zoomTeams).where(eq(zoomTeams.leagueId, league.id)).orderBy(asc(zoomTeams.position));
    const finished = await this.db
      .select({ homeTeamId: zoomMatches.homeTeamId, awayTeamId: zoomMatches.awayTeamId, homeGoals: zoomMatches.homeGoals, awayGoals: zoomMatches.awayGoals })
      .from(zoomMatches)
      .innerJoin(zoomRounds, eq(zoomRounds.id, zoomMatches.roundId))
      .where(and(eq(zoomRounds.product, product), eq(zoomRounds.leagueId, league.id), eq(zoomRounds.season, season), sql`${zoomRounds.endsAt} <= ${iso}`));
    const names = new Map(teams.map((t) => [t.id, { name: t.name, short: t.short }]));
    const table = zoomTable(teams.map((t) => t.id), finished).map((row, i) => ({ position: i + 1, team: { id: row.teamId, ...names.get(row.teamId)! }, ...row }));
    const cfg = await this.config(product);
    const roundsHere = [
      ...(await this.db.select().from(zoomRounds).where(and(eq(zoomRounds.product, product), eq(zoomRounds.leagueId, league.id), sql`${zoomRounds.endsAt} > ${iso}`)).orderBy(asc(zoomRounds.kickoffAt)).limit(2)),
      ...(await this.db.select().from(zoomRounds).where(and(eq(zoomRounds.product, product), eq(zoomRounds.leagueId, league.id), sql`${zoomRounds.endsAt} <= ${iso}`)).orderBy(desc(zoomRounds.endsAt)).limit(3)),
    ];
    const matches = roundsHere.length ? await this.db.select().from(zoomMatches).where(inArray(zoomMatches.roundId, roundsHere.map((r) => r.id))).orderBy(asc(zoomMatches.id)) : [];
    const lg = { id: league.id, slug: league.slug, name: league.name };
    const views = roundsHere.map((r) => this.roundView(r, matches.filter((m) => m.roundId === r.id), names, lg, now, cfg.closeSeconds));
    return {
      league: { ...lg, country: league.country, active: league.active },
      season,
      roundsPlayed: Math.max(0, ...finished.length ? [Math.round(finished.length / 10)] : [0]),
      table,
      current: views.filter((v) => v.status !== 'finished'),
      results: views.filter((v) => v.status === 'finished'),
    };
  }

  /** One match with every market (and, after full time, the seed to check the result). */
  async match(id: number, now = new Date(), product: ZoomProduct = 'zoom') {
    const [m] = await this.db.select().from(zoomMatches).where(eq(zoomMatches.id, id));
    if (!m) throw new NotFoundException({ message: 'Match not found', reason: 'not_found' });
    const [r] = await this.db.select().from(zoomRounds).where(eq(zoomRounds.id, m.roundId));
    if (r!.product !== product) throw new NotFoundException({ message: 'Match not found', reason: 'not_found' });
    const [league] = await this.db.select().from(zoomLeagues).where(eq(zoomLeagues.id, r!.leagueId));
    const teams = await this.teamMap([m.homeTeamId, m.awayTeamId]);
    const cfg = await this.config(product);
    const round = this.roundView(r!, [], teams, { id: league!.id, slug: league!.slug, name: league!.name }, now, cfg.closeSeconds);
    return { ...this.matchView(m, r!, teams, now, true), round: { ...round, matches: undefined } };
  }

  /* ---------------- betting ---------------- */

  async placeBet(userId: number, input: { legs: { matchId: number; market: string; pick: string }[]; stakeCents: number; clientRequestId: string }, now = new Date(), product: ZoomProduct = 'zoom') {
    const cfg = await this.config(product);
    const L = this.settings.betting;
    if (!L.bettingEnabled) throw new BadRequestException({ message: 'Betting is paused for a short while. Please try again later.', reason: 'betting_paused' });
    if (input.legs.length === 0) throw new BadRequestException({ message: 'Add at least one selection', reason: 'empty_slip' });
    if (input.legs.length > cfg.maxLegs) throw new BadRequestException({ message: `At most ${cfg.maxLegs} matches per bet`, reason: 'too_many_selections' });
    if (new Set(input.legs.map((l) => l.matchId)).size !== input.legs.length) throw new BadRequestException({ message: 'Only one pick per match', reason: 'same_match' });
    if (input.stakeCents < L.minStakeCents) throw new BadRequestException({ message: `The minimum stake is ${formatUsd(L.minStakeCents)}`, reason: 'stake_too_low' });
    if (input.stakeCents > L.maxStakeCents) throw new BadRequestException({ message: `The maximum stake is ${formatUsd(L.maxStakeCents)}`, reason: 'stake_too_high' });
    for (const l of input.legs) if (!isZoomPick(l.market, l.pick)) throw new BadRequestException({ message: 'Unknown market or pick', reason: 'bad_pick' });

    const [existing] = await this.db.select({ id: zoomBets.id }).from(zoomBets).where(and(eq(zoomBets.userId, userId), eq(zoomBets.clientRequestId, input.clientRequestId)));
    if (existing) return this.bet(userId, existing.id);
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, userId));
    if (u?.status !== 'active') throw new BadRequestException({ message: 'Your account must be active to bet', reason: 'not_active' });
    await this.fraud.assertNotFrozen(userId);
    // Bonus money is used first: while a player has bonus money, their own money can't be bet
    // here until the whole bonus has been staked on a sports ticket.
    if (this.settings.betting.bonusBettingEnabled) {
      const bonusCents = await this.bonus.spendableCents(this.db, userId);
      if (bonusCents > 0) {
        throw new BadRequestException({
          message: `Use your bonus first: stake all of your ${formatUsd(bonusCents)} bonus on one sports ticket, then you can bet with your own money here.`,
          reason: 'bonus_first',
          bonusCents,
        });
      }
    }

    const ids = input.legs.map((l) => l.matchId);
    const rows = await this.db
      .select({ m: zoomMatches, kickoffAt: zoomRounds.kickoffAt, product: zoomRounds.product })
      .from(zoomMatches)
      .innerJoin(zoomRounds, eq(zoomRounds.id, zoomMatches.roundId))
      .where(inArray(zoomMatches.id, ids));
    const byId = new Map(rows.map((r) => [r.m.id, r]));
    const legs = input.legs.map((l) => {
      const row = byId.get(l.matchId);
      if (!row || row.product !== product) throw new NotFoundException({ message: 'Match not found', reason: 'not_found' });
      if (row.kickoffAt.getTime() - now.getTime() <= cfg.closeSeconds * 1000) throw new ConflictException({ message: 'Betting on this match has closed', reason: 'betting_closed' });
      const odds = (row.m.odds as Record<string, Record<string, number>>)[l.market]?.[l.pick];
      if (!odds) throw new BadRequestException({ message: 'Unknown market or pick', reason: 'bad_pick' });
      return { ...l, oddsMilli: odds };
    });
    const potential = payoutOf(input.stakeCents, legs.map((l) => l.oddsMilli));
    if (potential > L.maxPayoutCents) {
      throw new BadRequestException({ message: `The maximum win per bet is ${formatUsd(L.maxPayoutCents)}. Lower your stake.`, reason: 'payout_too_high', maxPayoutCents: L.maxPayoutCents });
    }
    const total = legs.reduce((acc, l) => (acc * BigInt(l.oddsMilli)) / 1000n, 1000n);

    const betId = await this.db.transaction(async (tx) => {
      const [bet] = await tx
        .insert(zoomBets)
        .values({ userId, product, stakeCents: input.stakeCents, totalOddsMilli: Number(total), potentialPayoutCents: potential, clientRequestId: input.clientRequestId })
        .onConflictDoNothing()
        .returning({ id: zoomBets.id });
      if (!bet) return null; // the same request a moment ago
      await tx.insert(zoomBetLegs).values(legs.map((l) => ({ betId: bet.id, matchId: l.matchId, market: l.market, pick: l.pick, oddsMilli: l.oddsMilli })));
      await this.wallet.post(tx, {
        kind: 'stake',
        reference: `zoom-stake:${bet.id}`,
        description: `${PRODUCT_NAMES[product]} bet #${bet.id}`,
        legs: [
          { accountId: await this.wallet.playerAccountId(userId, tx), amountCents: -input.stakeCents },
          { accountId: await this.wallet.systemAccountId('house', tx), amountCents: input.stakeCents },
        ],
      });
      return bet.id;
    });
    if (betId === null) {
      const [again] = await this.db.select({ id: zoomBets.id }).from(zoomBets).where(and(eq(zoomBets.userId, userId), eq(zoomBets.clientRequestId, input.clientRequestId)));
      return this.bet(userId, again!.id);
    }
    // Agents earn their usual commission on real-money stakes.
    await this.commission.onTicketPlaced({ customerId: userId, ticketId: `zoom-${betId}`, stakeCents: input.stakeCents }).catch((e) => this.logger.warn(`Commission on Zoom bet ${betId}: ${(e as Error).message}`));
    return this.bet(userId, betId);
  }

  private async betViews(bets: (typeof zoomBets.$inferSelect)[], now = new Date()) {
    if (bets.length === 0) return [];
    const legs = await this.db
      .select({ l: zoomBetLegs, m: zoomMatches, r: zoomRounds })
      .from(zoomBetLegs)
      .innerJoin(zoomMatches, eq(zoomMatches.id, zoomBetLegs.matchId))
      .innerJoin(zoomRounds, eq(zoomRounds.id, zoomMatches.roundId))
      .where(inArray(zoomBetLegs.betId, bets.map((b) => b.id)))
      .orderBy(asc(zoomBetLegs.id));
    const teams = await this.teamMap([...new Set(legs.flatMap((x) => [x.m.homeTeamId, x.m.awayTeamId]))]);
    const leagues = new Map((await this.db.select().from(zoomLeagues)).map((l) => [l.id, l.name]));
    return bets.map((b) => ({
      id: b.id,
      stakeCents: b.stakeCents,
      totalOdds: b.totalOddsMilli / 1000,
      potentialPayoutCents: b.potentialPayoutCents,
      payoutCents: b.payoutCents,
      status: b.status,
      placedAt: b.placedAt.toISOString(),
      settledAt: b.settledAt?.toISOString() ?? null,
      legs: legs
        .filter((x) => x.l.betId === b.id)
        .map((x) => {
          const finished = now >= x.r.endsAt;
          const market = zoomMarket(x.l.market);
          return {
            matchId: x.m.id,
            league: leagues.get(x.r.leagueId),
            round: x.r.round,
            kickoffAt: x.r.kickoffAt.toISOString(),
            home: teams.get(x.m.homeTeamId)?.name,
            away: teams.get(x.m.awayTeamId)?.name,
            market: market?.name ?? x.l.market,
            pick: market?.picks.find((p) => p.key === x.l.pick)?.label ?? x.l.pick,
            odds: x.l.oddsMilli / 1000,
            won: x.l.won,
            score: finished ? `${x.m.homeGoals}-${x.m.awayGoals}` : null,
          };
        }),
    }));
  }

  async bet(userId: number, id: number) {
    const [b] = await this.db.select().from(zoomBets).where(and(eq(zoomBets.id, id), eq(zoomBets.userId, userId)));
    if (!b) throw new NotFoundException({ message: 'Bet not found', reason: 'not_found' });
    return (await this.betViews([b]))[0]!;
  }

  async myBets(userId: number, page: number, pageSize: number, product: ZoomProduct = 'zoom') {
    const rows = await this.db.select().from(zoomBets).where(and(eq(zoomBets.userId, userId), eq(zoomBets.product, product))).orderBy(desc(zoomBets.id)).limit(pageSize).offset((page - 1) * pageSize);
    const [{ n }] = (await this.db.execute<{ n: string }>(sql`select count(*) as n from zoom_bets where user_id = ${userId} and product = ${product}`)) as unknown as [{ n: string }];
    return { data: await this.betViews(rows), total: Number(n), page, pageSize };
  }

  /* ---------------- settlement ---------------- */

  /** Settles every bet whose matches have all reached full time; pays winners. Safe to run again. */
  async settleDue(now = new Date()) {
    const iso = now.toISOString();
    const due = await this.db.select().from(zoomRounds).where(and(isNull(zoomRounds.settledAt), lte(zoomRounds.endsAt, now))).orderBy(asc(zoomRounds.endsAt)).limit(50);
    let legs = 0;
    for (const r of due) {
      // Every leg on this round's matches gets its result (from the locked match row).
      const ms = await this.db.select().from(zoomMatches).where(eq(zoomMatches.roundId, r.id));
      for (const m of ms) {
        const open = await this.db.select().from(zoomBetLegs).where(and(eq(zoomBetLegs.matchId, m.id), isNull(zoomBetLegs.won)));
        for (const l of open) {
          await this.db.update(zoomBetLegs).set({ won: zoomPickWins(l.market, l.pick, { ...m, firstGoal: m.firstGoal as 'home' | 'away' | 'none' }) }).where(eq(zoomBetLegs.id, l.id));
          legs++;
        }
      }
      await this.db.update(zoomRounds).set({ settledAt: now }).where(eq(zoomRounds.id, r.id));
    }
    // Bets: lost as soon as one leg loses; won when every leg has won.
    const ready = await this.db.execute<{ id: string; lost: boolean }>(sql`
      select b.id, bool_or(l.won = false) as lost from zoom_bets b join zoom_bet_legs l on l.bet_id = b.id
      where b.status = 'open' group by b.id
      having bool_or(l.won = false) or bool_and(l.won is not null)
      limit 500`);
    let bets = 0;
    let paidCents = 0;
    for (const row of ready) {
      const id = Number(row.id);
      const done = await this.db.transaction(async (tx) => {
        const [b] = await tx.select().from(zoomBets).where(and(eq(zoomBets.id, id), eq(zoomBets.status, 'open'))).for('update');
        if (!b) return 0;
        if (row.lost) {
          await tx.update(zoomBets).set({ status: 'lost', payoutCents: 0, settledAt: new Date(iso) }).where(eq(zoomBets.id, id));
          return -1;
        }
        await this.wallet.post(tx, {
          kind: 'payout',
          reference: `zoom-payout:${id}`,
          description: `${PRODUCT_NAMES[b.product as ZoomProduct] ?? 'Zoom Football'} bet #${id} won`,
          legs: [
            { accountId: await this.wallet.systemAccountId('house', tx), amountCents: -b.potentialPayoutCents },
            { accountId: await this.wallet.playerAccountId(b.userId, tx), amountCents: b.potentialPayoutCents },
          ],
        });
        await tx.update(zoomBets).set({ status: 'won', payoutCents: b.potentialPayoutCents, settledAt: new Date(iso) }).where(eq(zoomBets.id, id));
        const name = PRODUCT_NAMES[b.product as ZoomProduct] ?? 'Zoom Football';
        await this.notifications.notifyUser(b.userId, 'bet_won', `${name} bet won!`, `Your bet #${id} won ${formatUsd(b.potentialPayoutCents)}. It is in your balance.`, b.product === 'virtual' ? '/virtual' : '/zoom-football').catch(() => undefined);
        return b.potentialPayoutCents;
      });
      if (done !== 0) bets++;
      if (done > 0) paidCents += done;
    }
    return { rounds: due.length, legs, bets, paidCents };
  }

  /* ---------------- staff ---------------- */

  async adminOverview(product: ZoomProduct = 'zoom') {
    const cfg = await this.config(product);
    await this.ensureLeagues();
    const leagues = await this.db.select().from(zoomLeagues).orderBy(asc(zoomLeagues.sort), asc(zoomLeagues.id));
    const teams = await this.db.select().from(zoomTeams).orderBy(asc(zoomTeams.leagueId), asc(zoomTeams.position));
    const seasons = await this.db.execute<{ league_id: number; season: number; round: number }>(sql`
      select distinct on (league_id) league_id, season, round from zoom_rounds where product = ${product} order by league_id, kickoff_at desc`);
    const at = new Map(seasons.map((s) => [Number(s.league_id), { season: Number(s.season), round: Number(s.round) }]));
    const paused = new Set(cfg.pausedLeagueIds ?? []);
    return {
      product,
      settings: cfg,
      leagues: leagues.map((l) => ({ id: l.id, slug: l.slug, name: l.name, country: l.country, sort: l.sort, active: l.active && !paused.has(l.id), latest: at.get(l.id) ?? null, teams: teams.filter((t) => t.leagueId === l.id).map((t) => ({ id: t.id, name: t.name, short: t.short, rating: t.rating, position: t.position })) })),
    };
  }

  /** Rename a league (both products), or pause/resume it for one product. */
  async updateLeague(id: number, patch: { name?: string; active?: boolean }, adminId = 0, product: ZoomProduct = 'zoom') {
    const [row] = patch.name ? await this.db.update(zoomLeagues).set({ name: patch.name }).where(eq(zoomLeagues.id, id)).returning() : await this.db.select().from(zoomLeagues).where(eq(zoomLeagues.id, id));
    if (!row) throw new NotFoundException('League not found');
    if (patch.active !== undefined) {
      const cfg = await this.config(product);
      const paused = new Set(cfg.pausedLeagueIds ?? []);
      if (patch.active) paused.delete(id);
      else paused.add(id);
      await this.saveConfig({ pausedLeagueIds: [...paused] }, adminId, product);
    }
    this.overviewCache.clear();
    return row;
  }

  /** New names and ratings apply to rounds scheduled from now on (scheduled matches keep theirs). */
  async updateTeam(id: number, patch: { name?: string; short?: string; rating?: number }) {
    const [row] = await this.db.update(zoomTeams).set(patch).where(eq(zoomTeams.id, id)).returning();
    if (!row) throw new NotFoundException('Team not found');
    this.overviewCache.clear();
    return row;
  }

  /** Schedule for staff: no result is shown before full time, to staff either. */
  async adminRounds(filter: 'upcoming' | 'live' | 'finished', page: number, pageSize: number, now = new Date(), product: ZoomProduct = 'zoom') {
    const iso = now.toISOString();
    const timeWhere = filter === 'upcoming' ? sql`${zoomRounds.kickoffAt} > ${iso}` : filter === 'live' ? sql`${zoomRounds.kickoffAt} <= ${iso} and ${zoomRounds.endsAt} > ${iso}` : sql`${zoomRounds.endsAt} <= ${iso}`;
    const rounds = await this.db
      .select()
      .from(zoomRounds)
      .where(and(eq(zoomRounds.product, product), timeWhere))
      .orderBy(filter === 'finished' ? desc(zoomRounds.endsAt) : asc(zoomRounds.kickoffAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const matches = rounds.length ? await this.db.select().from(zoomMatches).where(inArray(zoomMatches.roundId, rounds.map((r) => r.id))).orderBy(asc(zoomMatches.id)) : [];
    const teams = await this.teamMap([...new Set(matches.flatMap((m) => [m.homeTeamId, m.awayTeamId]))]);
    const leagues = new Map((await this.db.select().from(zoomLeagues)).map((l) => [l.id, { id: l.id, slug: l.slug, name: l.name }]));
    const stakes = matches.length
      ? await this.db.execute<{ match_id: number; bets: string; stake: string }>(sql`
          select l.match_id, count(*) as bets, coalesce(sum(b.stake_cents), 0) as stake from zoom_bet_legs l join zoom_bets b on b.id = l.bet_id
          where l.match_id in (${sql.join(matches.map((m) => sql`${m.id}`), sql`, `)}) group by l.match_id`)
      : [];
    const money = new Map(stakes.map((s) => [Number(s.match_id), { bets: Number(s.bets), stakeCents: Number(s.stake) }]));
    const cfg = await this.config(product);
    return {
      data: rounds.map((r) => ({
        ...this.roundView(r, matches.filter((m) => m.roundId === r.id), teams, leagues.get(r.leagueId)!, now, cfg.closeSeconds),
        settledAt: r.settledAt?.toISOString() ?? null,
        betting: matches.filter((m) => m.roundId === r.id).map((m) => ({ matchId: m.id, ...(money.get(m.id) ?? { bets: 0, stakeCents: 0 }) })),
      })),
      page,
      pageSize,
    };
  }

  async adminBets(filter: { status?: 'open' | 'won' | 'lost'; userId?: number }, page: number, pageSize: number, product: ZoomProduct = 'zoom') {
    const where = and(eq(zoomBets.product, product), filter.status ? eq(zoomBets.status, filter.status) : undefined, filter.userId ? eq(zoomBets.userId, filter.userId) : undefined);
    const rows = await this.db.select().from(zoomBets).where(where).orderBy(desc(zoomBets.id)).limit(pageSize).offset((page - 1) * pageSize);
    const people = rows.length ? await this.db.select({ id: users.id, fullName: users.fullName, phone: users.phone }).from(users).where(inArray(users.id, [...new Set(rows.map((r) => r.userId))])) : [];
    const who = new Map(people.map((p) => [p.id, p]));
    const views = await this.betViews(rows);
    return { data: views.map((v, i) => ({ ...v, player: who.get(rows[i]!.userId) ?? null, userId: rows[i]!.userId })), page, pageSize };
  }

  /** Money report for a period: stakes, winnings paid, profit, by league. */
  async report(from: Date | null, to: Date | null, product: ZoomProduct = 'zoom') {
    const f = from?.toISOString() ?? null;
    const t = to?.toISOString() ?? null;
    const between = sql`b.product = ${product} and b.placed_at >= coalesce(${f}::timestamptz, '-infinity') and b.placed_at < coalesce(${t}::timestamptz, 'infinity')`;
    const [tot] = await this.db.execute<{ bets: string; stake: string; paid: string; open_stake: string; players: string; won: string; lost: string }>(sql`
      select count(*) as bets, coalesce(sum(stake_cents), 0) as stake, coalesce(sum(payout_cents), 0) as paid,
        coalesce(sum(stake_cents) filter (where status = 'open'), 0) as open_stake, count(distinct user_id) as players,
        count(*) filter (where status = 'won') as won, count(*) filter (where status = 'lost') as lost
      from zoom_bets b where ${between}`);
    const byLeague = await this.db.execute<{ league: string; bets: string; stake: string; paid: string }>(sql`
      select lg.name as league, count(distinct b.id) as bets, coalesce(sum(b.stake_cents / x.legs), 0) as stake, coalesce(sum(coalesce(b.payout_cents, 0) / x.legs), 0) as paid
      from zoom_bets b
      join (select bet_id, count(*) as legs from zoom_bet_legs group by bet_id) x on x.bet_id = b.id
      join zoom_bet_legs l on l.bet_id = b.id join zoom_matches m on m.id = l.match_id join zoom_rounds r on r.id = m.round_id join zoom_leagues lg on lg.id = r.league_id
      where ${between} group by lg.name order by lg.name`);
    const stake = Number(tot!.stake);
    const paid = Number(tot!.paid);
    const settledStake = stake - Number(tot!.open_stake);
    return {
      bets: Number(tot!.bets),
      players: Number(tot!.players),
      won: Number(tot!.won),
      lost: Number(tot!.lost),
      stakeCents: stake,
      paidCents: paid,
      openStakeCents: Number(tot!.open_stake),
      // Profit on settled bets only (open bets can still win).
      profitCents: settledStake - paid,
      marginBp: settledStake > 0 ? Math.round(((settledStake - paid) / settledStake) * 10_000) : 0,
      byLeague: byLeague.map((r) => ({ league: r.league, bets: Number(r.bets), stakeCents: Math.round(Number(r.stake)), paidCents: Math.round(Number(r.paid)) })),
    };
  }
}

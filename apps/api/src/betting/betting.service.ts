import { randomInt } from 'node:crypto';
import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  alias,
  and,
  freeBets,
  lt,
  lte,
  isNull,
  or,
  competitions,
  count,
  desc,
  eq,
  events,
  inArray,
  markets,
  selections,
  sports,
  sql,
  teams,
  ticketSelections,
  settlementHistory,
  adminUsers,
  bookedSlips,
  tickets,
  users,
  type DbHandle,
} from '@betpro/db';
import { COMBINABLE_MARKETS, MARKETS, priceCombined, ticketUnits, oneLossRefund, type MatchMarketOdds, decidedByScore, selectionDecided, isStaffMarket, isLiveStaffMarket, liveLock, selectionLock, combinedOddsMilli, evaluateTicket, formatUsd, payoutCents, potentialPayout, settleMarket, pickName, withTeams, splitFreeBetWinnings, splitWinnings, toOddsMilli, autoSettle, type MatchEventItem, type MatchPlayers, type MatchStat, type Score, type SelectionOutcome } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { WalletService } from '../wallet/wallet.service';
import { BonusService, bonusAllAtOnce } from '../wallet/bonus.service';
import { CommissionService } from '../agents/commission.service';
import { RewardsService } from '../rewards/rewards.module';
import { SettingsService } from '../settings/settings.module';
import { NotificationsService } from '../notifications/notifications.service';
import { FraudService, frozenError } from '../fraud/fraud.service';

export interface PlaceTicketInput {
  selections: { selectionId: number; odds: number }[];
  stakeCents: number;
  /** Accept automatically if a price has gone UP since the player added it. */
  acceptHigherOdds: boolean;
  clientRequestId: string;
  /** Use this free bet as the stake (stakeCents must equal its amount). */
  freeBetId?: number;
  /** Bonus ticket: the stake comes from the bonus account. */
  useBonus?: boolean;
  /** COMBINED selections: 2-3 picks from one match, priced together (odds as shown to the player). */
  combos?: { selectionIds: number[]; odds: number }[];
}

class OddsChanged extends HttpException {
  constructor(changes: { selectionId: number; odds: number | null }[], comboChanges: { index: number; odds: number | null }[] = []) {
    super(
      { message: 'Some odds have changed. Please review your bet slip.', reason: 'odds_changed', changes, comboChanges },
      HttpStatus.CONFLICT,
    );
  }
}

/** Marks a selection removed because its match did not start in time (the postponement rule applies). */
export const POSTPONED_MARK = '(postponed)';

const isOutcome = (v: unknown): v is SelectionOutcome => v === 'won' || v === 'lost' || v === 'void' || v === 'half_won' || v === 'half_lost';

/** A match still "live" this long after kick-off has a stuck feed: staff may enter results from official sources. */
const STUCK_HOURS = 4;

@Injectable()
export class BettingService {
  private readonly logger = new Logger('Betting');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(CommissionService) private readonly commission: CommissionService,
    @Inject(RewardsService) private readonly rewards: RewardsService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(BonusService) private readonly bonus: BonusService,
    @Inject(FraudService) private readonly fraud: FraudService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  limits() {
    const s = this.settings.betting;
    return {
      minStakeCents: s.minStakeCents,
      maxStakeCents: s.maxStakeCents,
      maxPayoutCents: s.maxPayoutCents,
      postponedVoidHours: s.postponedVoidHours,
      maxSelections: s.maxSelections,
      bettingEnabled: s.bettingEnabled,
      liveBettingEnabled: s.liveBettingEnabled,
      combinedEnabled: s.combinedEnabled,
      freeBet: {
        maxSelections: s.freeBetMaxSelections,
        minTotalOdds: s.freeBetMinTotalOddsMilli / 1000,
      },
      bonus: {
        enabled: s.bonusBettingEnabled,
        minSelections: s.bonusMinSelections,
        maxSelections: s.bonusMaxSelections,
        minSelectionOdds: s.bonusMinSelectionOddsMilli / 1000,
        minTotalOdds: s.bonusMinTotalOddsMilli / 1000,
        maxWinCents: s.bonusMaxWinCents,
      },
    };
  }

  /* ---------------- placing ---------------- */

  /** Everything needed to check selections (market, match state, teams). */
  /** Saves a bet slip under a short code anyone can load (Book bet). */
  async bookSlip(slip: { selections: { selectionId: number }[]; combos: { legs: { selectionId: number }[] }[] }, userId: number | null) {
    const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 8; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) code += ABC[randomInt(ABC.length)];
      const [row] = await this.db.insert(bookedSlips).values({ code, slip, userId }).onConflictDoNothing().returning({ code: bookedSlips.code });
      if (row) return { code: row.code };
    }
    throw new ConflictException('Could not make a booking code, try again');
  }

  /**
   * A booked slip with today's prices. Picks that can no longer be bet on (match started, market closed...)
   * are left out and counted in `removed`.
   */
  async loadBooking(codeIn: string) {
    const code = codeIn.trim().toUpperCase();
    const [b] = await this.db.select().from(bookedSlips).where(eq(bookedSlips.code, code)).limit(1);
    if (!b) throw new NotFoundException({ message: 'No booking with this code', reason: 'booking_not_found' });
    await this.db.update(bookedSlips).set({ loads: sql`${bookedSlips.loads} + 1` }).where(eq(bookedSlips.id, b.id));
    type Sel = { selectionId: number; odds: number } & Record<string, unknown>;
    type Combo = { eventId: number; odds: number; legs: ({ selectionId: number; odds: number } & Record<string, unknown>)[] } & Record<string, unknown>;
    const slip = b.slip as { selections?: Sel[]; combos?: Combo[] };
    const sels = slip.selections ?? [];
    const combos = slip.combos ?? [];
    const rows = await this.loadLegRows([...sels.map((x) => x.selectionId), ...combos.flatMap((c) => c.legs.map((l) => l.selectionId))]);
    const byId = new Map(rows.map((r) => [r.selectionId, r]));
    const now = Date.now();
    const outSels = sels.flatMap((x) => {
      const r = byId.get(x.selectionId);
      return r && this.bettable(r, now) ? [{ ...x, odds: Number(r.odds) }] : [];
    });
    const outCombos: Combo[] = [];
    for (const c of combos) {
      const q = await this.quoteCombined(c.legs.map((l) => l.selectionId), rows.filter((r) => c.legs.some((l) => l.selectionId === r.selectionId)));
      if (q.ok) outCombos.push({ ...c, odds: q.odds, legs: c.legs.map((l) => ({ ...l, odds: Number(byId.get(l.selectionId)?.odds ?? l.odds) })) });
    }
    return { code: b.code, selections: outSels, combos: outCombos, removed: sels.length + combos.length - outSels.length - outCombos.length };
  }

  private async loadLegRows(ids: number[]) {
    const home = alias(teams, 'home');
    const away = alias(teams, 'away');
    const rows = await this.db
      .select({
        selectionId: selections.id,
        label: selections.label,
        selectionName: selections.name,
        odds: selections.odds,
        selectionOpen: selections.open,
        marketName: markets.name,
        marketKey: markets.key,
        marketOpen: markets.open,
        eventId: events.id,
        status: events.status,
        startsAt: events.startsAt,
        liveOddsUpdatedAt: events.liveOddsUpdatedAt,
        providerStatus: events.providerStatus,
        elapsedMinutes: events.elapsedMinutes,
        scoreChangedAt: events.scoreChangedAt,
        redCardAt: events.redCardAt,
        homeScore: events.homeScore,
        awayScore: events.awayScore,
        halftimeHome: events.halftimeHomeScore,
        halftimeAway: events.halftimeAwayScore,
        sportActive: sports.active,
        competitionActive: competitions.active,
        homeName: home.name,
        awayName: away.name,
      })
      .from(selections)
      .innerJoin(markets, eq(markets.id, selections.marketId))
      .innerJoin(events, eq(events.id, markets.eventId))
      .innerJoin(sports, eq(sports.id, events.sportId))
      .innerJoin(competitions, eq(competitions.id, events.competitionId))
      .innerJoin(home, eq(home.id, events.homeTeamId))
      .innerJoin(away, eq(away.id, events.awayTeamId))
      .where(inArray(selections.id, ids.length ? ids : [-1]));
    return rows;
  }

  /** Can this selection be bet on right now? (before kick-off, or live with usable prices and an undecided market) */
  private bettable(r: Awaited<ReturnType<BettingService['loadLegRows']>>[number] | undefined, now: number) {
    if (!r || !r.selectionOpen || !r.marketOpen || !r.sportActive || !r.competitionActive) return false;
    const preMatch = r.status === 'scheduled' && r.startsAt.getTime() > now;
    // Live: refused while prices are locked (goal just scored, late in the match, extra time,
    // feed paused...) and for markets the score has already decided.
    // Staff markets have pre-match prices only, so they close at kick-off.
    // Also each price's own rules: the leading team's options while it leads big, very low prices.
    const liveOk =
      r.status === 'live' &&
      (!isStaffMarket(r.marketKey) || isLiveStaffMarket(r.marketKey)) &&
      liveLock(r, this.settings.betting, new Date(now), r.marketKey) === null &&
      !decidedByScore(r.marketKey, r.homeScore, r.awayScore) &&
      !selectionDecided(r.marketKey, r.label, { home: r.homeScore, away: r.awayScore, providerStatus: r.providerStatus, elapsedMinutes: r.elapsedMinutes, halftimeHome: r.halftimeHome, halftimeAway: r.halftimeAway }) &&
      selectionLock(r.marketKey, r.label, Number(r.odds), { home: r.homeScore, away: r.awayScore }, this.settings.betting) === null;
    return preMatch || liveOk;
  }

  /** Inputs for COMBINED pricing: the match's complete result, double chance, total-goals and both-teams-to-score markets. */
  private async eventMarketOdds(eventId: number): Promise<MatchMarketOdds> {
    const rows = await this.db
      .select({ key: markets.key, label: selections.label, odds: selections.odds })
      .from(markets)
      .innerJoin(selections, and(eq(selections.marketId, markets.id), eq(selections.open, true)))
      .where(and(eq(markets.eventId, eventId), eq(markets.open, true), inArray(markets.key, [...COMBINABLE_MARKETS])));
    const by: Record<string, Record<string, number>> = {};
    for (const r of rows) (by[r.key] ??= {})[r.label] = Number(r.odds);
    // Only complete markets count (every outcome open).
    const out: MatchMarketOdds = {};
    for (const k of COMBINABLE_MARKETS) {
      const labels = MARKETS[k].labels as readonly string[];
      if (by[k] && labels.every((l) => l in by[k]!)) out[k] = by[k];
    }
    return out;
  }

  /**
   * The COMBINED price for some picks of one match, or why they can't be combined.
   * Used by the bet slip while building, and again (always) when the ticket is placed.
   */
  async quoteCombined(selectionIds: number[], rowsIn?: Awaited<ReturnType<BettingService['loadLegRows']>>) {
    if (!this.settings.betting.combinedEnabled) return { ok: false as const, reason: 'combined_disabled', message: 'COMBINED bets are not available right now' };
    const unique = [...new Set(selectionIds)];
    if (unique.length !== selectionIds.length) return { ok: false as const, reason: 'combined_duplicate', message: 'The same pick appears twice' };
    const rows = rowsIn ?? (await this.loadLegRows(unique));
    const byId = new Map(rows.map((r) => [r.selectionId, r]));
    const rs = unique.map((id) => byId.get(id));
    const now = Date.now();
    if (rs.some((r) => !this.bettable(r, now))) return { ok: false as const, reason: 'combined_unavailable', message: 'One of these picks is no longer available' };
    const legs = rs as NonNullable<(typeof rs)[number]>[];
    if (new Set(legs.map((r) => r.eventId)).size !== 1) return { ok: false as const, reason: 'combined_mixed_events', message: 'All picks of a COMBINED bet must be from the same match' };
    if (legs[0]!.status !== 'scheduled') return { ok: false as const, reason: 'combined_live', message: 'COMBINED bets are available before kick-off only' };
    const priced = priceCombined(await this.eventMarketOdds(legs[0]!.eventId), legs.map((r) => ({ marketKey: r.marketKey, label: r.label, odds: Number(r.odds) })), this.settings.betting.combinedMarginBp);
    if (!priced.ok) return { ok: false as const, reason: `combined_${priced.reason}`, message: priced.message };
    return { ok: true as const, odds: priced.odds, oddsMilli: toOddsMilli(priced.odds), legs: legs.length, eventId: legs[0]!.eventId, rows: legs };
  }

  /** Checks every selection (and COMBINED group) is still bettable at the price the player saw. */
  private async validateLegs(input: PlaceTicketInput) {
    const comboIds = (input.combos ?? []).flatMap((c) => c.selectionIds);
    const rows = await this.loadLegRows([...input.selections.map((s) => s.selectionId), ...comboIds]);

    const byId = new Map(rows.map((r) => [r.selectionId, r]));
    const now = Date.now();
    const changes: { selectionId: number; odds: number | null }[] = [];
    const legs: { row: (typeof rows)[number]; oddsMilli: number }[] = [];
    const seenEvents = new Set<number>();

    for (const s of input.selections) {
      const r = byId.get(s.selectionId);
      if (!r || !this.bettable(r, now)) {
        changes.push({ selectionId: s.selectionId, odds: null }); // no longer available
        continue;
      }
      if (seenEvents.has(r.eventId)) throw new BadRequestException({ message: 'Only one selection per match is allowed', reason: 'same_event' });
      seenEvents.add(r.eventId);
      const current = toOddsMilli(Number(r.odds));
      const wanted = toOddsMilli(s.odds);
      if (current !== wanted && !(current > wanted && input.acceptHigherOdds)) {
        changes.push({ selectionId: s.selectionId, odds: current / 1000 });
        continue;
      }
      legs.push({ row: r, oddsMilli: current });
    }
    // COMBINED groups: one price for the group, always recalculated here.
    const combos: { rows: Awaited<ReturnType<BettingService['loadLegRows']>>; oddsMilli: number }[] = [];
    const comboChanges: { index: number; odds: number | null }[] = [];
    for (const [index, c] of (input.combos ?? []).entries()) {
      const q = await this.quoteCombined(c.selectionIds, rows);
      if (!q.ok) {
        if (q.reason === 'combined_unavailable') {
          comboChanges.push({ index, odds: null });
          continue;
        }
        throw new BadRequestException({ message: q.message, reason: q.reason });
      }
      if (seenEvents.has(q.eventId)) throw new BadRequestException({ message: 'A match can be on a ticket once: as a normal selection or as COMBINED', reason: 'same_event' });
      seenEvents.add(q.eventId);
      const wanted = toOddsMilli(c.odds);
      if (q.oddsMilli !== wanted && !(q.oddsMilli > wanted && input.acceptHigherOdds)) {
        comboChanges.push({ index, odds: q.oddsMilli / 1000 });
        continue;
      }
      combos.push({ rows: q.rows, oddsMilli: q.oddsMilli });
    }
    if (changes.length > 0 || comboChanges.length > 0) throw new OddsChanged(changes, comboChanges);
    return { legs, combos };

  }


  async place(userId: number, input: PlaceTicketInput) {
    const L = this.limits();
    if (!L.bettingEnabled) throw new BadRequestException({ message: 'Betting is paused for a short while. Please try again later.', reason: 'betting_paused' });
    const ids = [...input.selections.map((s) => s.selectionId), ...(input.combos ?? []).flatMap((c) => c.selectionIds)];
    if (ids.length === 0) throw new BadRequestException({ message: 'Add at least one selection', reason: 'empty_slip' });
    if (ids.length > L.maxSelections) throw new BadRequestException({ message: `At most ${L.maxSelections} selections per ticket`, reason: 'too_many_selections' });
    if (new Set(ids).size !== ids.length) throw new BadRequestException({ message: 'The same selection appears twice', reason: 'duplicate_selection' });
    if (input.useBonus && input.freeBetId) throw new BadRequestException({ message: 'Use either a free bet or your bonus balance, not both', reason: 'bonus_and_free_bet' });
    if (input.useBonus && !this.settings.betting.bonusBettingEnabled) throw new BadRequestException({ message: 'Bonus tickets are not available right now', reason: 'bonus_disabled' });
    // A bonus ticket stakes the whole bonus balance at once (the player chooses whether to use it).
    // The final check is made again under the row locks when it is paid.
    if (input.useBonus) {
      const bonusCents = await this.bonus.spendableCents(this.db, userId);
      if (bonusCents <= 0) throw new BadRequestException({ message: 'You have no bonus money to use', reason: 'insufficient_bonus' });
      const required = BonusService.requiredBonusStake(bonusCents, L.maxStakeCents);
      if (input.stakeCents !== required) throw bonusAllAtOnce(required);
    }
    if (!input.freeBetId && !input.useBonus && input.stakeCents < L.minStakeCents) throw new BadRequestException({ message: `The minimum stake is ${formatUsd(L.minStakeCents)}`, reason: 'stake_too_low' });
    if (!input.freeBetId && input.stakeCents > L.maxStakeCents) throw new BadRequestException({ message: `The maximum stake is ${formatUsd(L.maxStakeCents)}`, reason: 'stake_too_high' });

    // Same request sent twice (double tap / retry): return the ticket that was already placed.
    const [existing] = await this.db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.userId, userId), eq(tickets.clientRequestId, input.clientRequestId)));
    if (existing) return this.ticket(userId, existing.id);
    await this.fraud.assertNotFrozen(userId);
    if (await this.fraud.checkBetVelocity(userId)) throw frozenError();

    let { legs, combos } = await this.validateLegs(input);
    if (legs.some((l) => l.row.status === 'live') && this.settings.betting.liveBetDelaySeconds > 0) {
      // Live bet delay: wait, then re-check prices and suspensions before accepting, so nobody
      // can bet on something that already happened on the pitch.
      await new Promise((r) => setTimeout(r, this.settings.betting.liveBetDelaySeconds * 1000));
      ({ legs, combos } = await this.validateLegs({
        ...input,
        acceptHigherOdds: false,
        selections: legs.map((l) => ({ selectionId: l.row.selectionId, odds: l.oddsMilli / 1000 })),
        combos: combos.map((c) => ({ selectionIds: c.rows.map((r) => r.selectionId), odds: c.oddsMilli / 1000 })),
      }));
    }
    // A COMBINED selection counts once, at its combined price.
    const oddsList = [...legs.map((l) => l.oddsMilli), ...combos.map((c) => c.oddsMilli)];
    const b = this.settings.betting;
    if (input.useBonus) {
      // Bonus ticket rules (set by staff in Betting settings).
      const problem =
        oddsList.length < b.bonusMinSelections
          ? `A bonus ticket needs at least ${b.bonusMinSelections} selections`
          : oddsList.length > b.bonusMaxSelections
            ? `A bonus ticket can have at most ${b.bonusMaxSelections} selections`
          : oddsList.some((o) => o < b.bonusMinSelectionOddsMilli)
            ? `Every selection on a bonus ticket needs odds of at least ${(b.bonusMinSelectionOddsMilli / 1000).toFixed(2)}`
            : combinedOddsMilli(oddsList) < b.bonusMinTotalOddsMilli
              ? `A bonus ticket needs total odds of at least ${(b.bonusMinTotalOddsMilli / 1000).toFixed(2)}`
              : null;
      if (problem) throw new BadRequestException({ message: problem, reason: 'bonus_rules' });
    }
    // What the customer would receive: the full stake × odds (BetProStar takes nothing from winnings).
    // Free bets and bonus tickets: the stake isn't returned, so all of the net winnings.
    const split = input.freeBetId || input.useBonus
      ? splitFreeBetWinnings(input.stakeCents, payoutCents(input.stakeCents, oddsList))
      : potentialPayout(input.stakeCents, oddsList);
    const bonusMaxWin = input.useBonus && b.bonusMaxWinCents > 0 ? b.bonusMaxWinCents : null;
    const potential = bonusMaxWin === null ? split.payoutCents : Math.min(split.payoutCents, bonusMaxWin);
    if (potential > L.maxPayoutCents) {
      throw new BadRequestException({
        message: `The maximum win per ticket is ${formatUsd(L.maxPayoutCents)}. Lower your stake.`,
        reason: 'max_payout_exceeded',
        maxPayoutCents: L.maxPayoutCents,
      });
    }

    const ticketId = await this.db.transaction(async (tx) => {
      // Free bet: lock it and check it is this player's, unused, unexpired, the right amount and
      // that the ticket meets its minimum odds. It is consumed in the same transaction.
      if (input.freeBetId) {
        const [fb] = await tx.select().from(freeBets).where(eq(freeBets.id, input.freeBetId)).for('update');
        const problem = !fb || fb.userId !== userId
          ? 'This free bet is not available'
          : fb.status !== 'available' || fb.expiresAt <= new Date()
            ? 'This free bet has already been used or has expired'
            : fb.amountCents !== input.stakeCents
              ? `This free bet must be used in full (${formatUsd(fb.amountCents)})`
              : oddsList.length > b.freeBetMaxSelections
                ? `A free-bet ticket can have at most ${b.freeBetMaxSelections} selections`
                : combinedOddsMilli(oddsList) < Math.max(fb.minOddsMilli, b.freeBetMinTotalOddsMilli)
                  ? `This free bet needs total odds of at least ${(Math.max(fb.minOddsMilli, b.freeBetMinTotalOddsMilli) / 1000).toFixed(2)}`
                  : null;
        if (problem) throw new BadRequestException({ message: problem, reason: 'free_bet_invalid' });
      }
      const [t] = await tx
        .insert(tickets)
        .values({
          userId,
          stakeCents: input.stakeCents,
          totalOddsMilli: combinedOddsMilli(oddsList),
          potentialPayoutCents: potential,
          potentialGrossCents: split.grossCents,
          clientRequestId: input.clientRequestId,
          freeBetId: input.freeBetId ?? null,
          commissionBp: 0,
          bonusStake: Boolean(input.useBonus),
          bonusMaxWinCents: input.useBonus ? (bonusMaxWin ?? 0) : null,
        })
        .returning({ id: tickets.id });
      const legRow = (r: (typeof legs)[number]['row'], oddsMilli: number, combo?: { group: number; oddsMilli: number }) => ({
        ticketId: t!.id,
        selectionId: r.selectionId,
        eventId: r.eventId,
        oddsMilli,
        eventStartsAt: r.startsAt,
        eventName: `${r.homeName} vs ${r.awayName}`,
        marketName: withTeams(r.marketName, r.homeName, r.awayName),
        selectionName: pickName(r.marketKey, r.label, r.selectionName, r.homeName, r.awayName),
        comboGroup: combo?.group ?? null,
        comboOddsMilli: combo?.oddsMilli ?? null,
      });
      await tx.insert(ticketSelections).values([
        ...legs.map((l) => legRow(l.row, l.oddsMilli)),
        ...combos.flatMap((c, i) => c.rows.map((r) => legRow(r, toOddsMilli(Number(r.odds)), { group: i + 1, oddsMilli: c.oddsMilli }))),
      ]);
      if (input.freeBetId) {
        await tx.update(freeBets).set({ status: 'used', usedTicketId: t!.id, usedAt: new Date() }).where(eq(freeBets.id, input.freeBetId));
        return t!.id; // no money leaves the wallet
      }
      if (input.useBonus) {
        // Paid from the bonus account (soonest-expiring bonus first); fails the whole ticket if there isn't enough.
        const expiresAt = await this.bonus.spend(tx, userId, input.stakeCents, t!.id, { maxStakeCents: L.maxStakeCents });
        await tx.update(tickets).set({ bonusExpiresAt: expiresAt }).where(eq(tickets.id, t!.id));
        return t!.id;
      }
      // Stake leaves the player's wallet in the same database transaction: no ticket without payment.
      const playerAcc = await this.wallet.playerAccountId(userId, tx);
      const house = await this.wallet.systemAccountId('house', tx);
      await this.wallet.post(tx, {
        kind: 'stake',
        reference: `stake:ticket:${t!.id}`,
        description: `Stake on ticket #${t!.id}`,
        legs: [
          { accountId: playerAcc, amountCents: -input.stakeCents },
          { accountId: house, amountCents: input.stakeCents },
        ],
      });
      return t!.id;
    });

    // Agent commission is paid on real-money stakes only, not on free bets or bonus tickets.
    if (!input.freeBetId && !input.useBonus) {
      await this.commission.onTicketPlaced({ customerId: userId, ticketId: String(ticketId), stakeCents: input.stakeCents });
      await this.rewards.onRealMoneyBet(userId, input.stakeCents);
    }
    this.logger.log(`Ticket #${ticketId} placed by user ${userId}: ${input.stakeCents}c on ${legs.length} selection(s)`);
    return this.ticket(userId, ticketId);
  }

  /* ---------------- settling ---------------- */

  /**
   * Settles every pending selection whose match finished at least SETTLE_DELAY_MINUTES (5) ago or
   * was cancelled, voids selections whose
   * match has not started within POSTPONED_VOID_HOURS (2 h) of the kick-off time at which the bet
   * was placed, then re-evaluates every ticket touched. Safe to run repeatedly.
   */
  async settlePending(): Promise<{ selections: number; tickets: number; postponedVoids: number }> {
    const notStartedCutoff = new Date(Date.now() - this.settings.betting.postponedVoidHours * 3_600_000);
    // Settle a few minutes after the final whistle, once the final score and statistics are in.
    const settleBefore = new Date(Date.now() - this.config.SETTLE_DELAY_MINUTES * 60_000);
    const pending = await this.db
      .select({
        id: ticketSelections.id,
        ticketId: ticketSelections.ticketId,
        eventId: ticketSelections.eventId,
        status: events.status,
        betKickoff: ticketSelections.eventStartsAt,
        home: events.regulationHomeScore,
        away: events.regulationAwayScore,
        htHome: events.halftimeHomeScore,
        htAway: events.halftimeAwayScore,
        marketKey: markets.key,
        marketId: markets.id,
        marketName: markets.name,
        label: selections.label,
        selectionName: selections.name,
        staffResult: selections.staffResult,
        finishedAt: events.finishedAt,
        finalDetailsAt: events.finalDetailsAt,
        providerStatus: events.providerStatus,
        matchStats: events.matchStats,
        matchEvents: events.matchEvents,
        matchPlayers: events.matchPlayers,
      })
      .from(ticketSelections)
      .innerJoin(events, eq(events.id, ticketSelections.eventId))
      .innerJoin(selections, eq(selections.id, ticketSelections.selectionId))
      .innerJoin(markets, eq(markets.id, selections.marketId))
      .where(
        and(
          eq(ticketSelections.result, 'pending'),
          or(
            eq(events.status, 'cancelled'),
            // (no finish time recorded = finished long ago)
            and(eq(events.status, 'finished'), or(isNull(events.finishedAt), lte(events.finishedAt, settleBefore))),
            // The feed stopped during the match: staff entered the result from official sources.
            and(eq(events.status, 'live'), lt(events.startsAt, new Date(Date.now() - STUCK_HOURS * 3_600_000)), sql`${selections.staffResult} is not null`),
            // Postponed (or simply never kicked off): not started 2 h after the bet's kick-off time.
            and(inArray(events.status, ['scheduled', 'postponed']), lt(ticketSelections.eventStartsAt, notStartedCutoff)),
          ),
        ),
      );

    const touched = new Set<number>();
    let settledSelections = 0;
    let postponedVoids = 0;
    for (const p of pending) {
      let result: SelectionOutcome;
      let voidReason: string | null = null;
      // What decided it, and the data used (kept in the settlement history).
      let source: 'score' | 'statistics' | 'staff' | 'match_rule';
      const ht = p.htHome !== null && p.htAway !== null ? { home: p.htHome, away: p.htAway } : null;
      const data: Record<string, unknown> = { market: p.marketName, selection: p.selectionName, score: p.home === null || p.away === null ? null : `${p.home}-${p.away}`, halfTime: ht ? `${ht.home}-${ht.away}` : null };
      if (p.status === 'cancelled') {
        result = 'void';
        voidReason = 'Match cancelled';
        source = 'match_rule';
      } else if (p.status === 'scheduled' || p.status === 'postponed') {
        result = 'void';
        voidReason = `Match not started within ${this.settings.betting.postponedVoidHours} hours ${POSTPONED_MARK}`;
        source = 'match_rule';
        postponedVoids++;
      } else if (isOutcome(p.staffResult)) {
        // A result entered by staff (any market) comes first.
        result = p.staffResult;
        source = 'staff';
        if (result === 'void') voidReason = 'Voided by our team';
      } else if (p.home === null || p.away === null) continue; // no verified final score yet: stays pending
      else {
        const r = settleMarket(p.marketKey, p.label, { home: p.home, away: p.away }, ht);
        if (r === 'staff') {
          // Corners, cards, goal scorers…: read from the final match statistics, events and line-ups.
          // Without verified data it stays pending for staff (a result is never guessed).
          const auto = await this.autoResult(p, { home: p.home, away: p.away }, ht);
          if (auto) {
            result = auto;
            source = 'statistics';
            data.statistics = Array.isArray(p.matchStats) ? p.matchStats : null;
            if (auto === 'void') voidReason = 'Stake returned under the market rules';
          } else continue; // no verified data and no staff decision yet: stays pending (never guessed)
        } else if (r === 'needs_ht') continue; // waits for the official half-time score
        else {
          result = r;
          source = 'score';
        }
      }
      const updated = await this.db
        .update(ticketSelections)
        .set({ result, voidReason, settledAt: new Date() })
        .where(and(eq(ticketSelections.id, p.id), eq(ticketSelections.result, 'pending')))
        .returning({ id: ticketSelections.id });
      if (updated.length) {
        settledSelections++;
        touched.add(p.ticketId);
        await this.db.insert(settlementHistory).values({ ticketSelectionId: p.id, ticketId: p.ticketId, eventId: p.eventId, result, source, reason: voidReason, data });
      }
    }

    let settledTickets = 0;
    for (const id of touched) {
      if (await this.settleTicket(id)) settledTickets++;
      // A lost ticket is settled at its first losing match; the refund waits until every match is decided.
      await this.applyOneLossRefund(id);
    }
    return { selections: settledSelections, tickets: settledTickets, postponedVoids };
  }

  /**
   * Result of a corners / cards / goal-scorer… selection from the final match data, or null when it
   * cannot be decided automatically. Uses only the final details fetched a few minutes after the end
   * (never live or partial figures).
   */
  private async autoResult(
    p: { finishedAt: Date | null; finalDetailsAt: Date | null; providerStatus: string | null; matchStats: unknown; matchEvents: unknown; matchPlayers: unknown; marketId: number; marketName: string; selectionName: string; marketKey: string },
    ft: Score,
    ht: Score | null,
  ): Promise<SelectionOutcome | null> {
    // Statistics, events and line-ups are trusted only from the final details fetched after the
    // whistle. Until then only markets the official score alone decides (goals, correct score…) settle.
    const final = p.finalDetailsAt !== null;
    // "Other" correct scores and "more N" goal counts need the market's other options.
    const options = /other|more|over/i.test(p.selectionName)
      ? (await this.db.select({ name: selections.name }).from(selections).where(eq(selections.marketId, p.marketId))).map((o) => o.name)
      : undefined;
    return autoSettle(p.marketName, p.selectionName, {
      ft,
      ht,
      stats: final && Array.isArray(p.matchStats) ? (p.matchStats as MatchStat[]) : null,
      events: final && Array.isArray(p.matchEvents) ? (p.matchEvents as MatchEventItem[]) : null,
      players: final && p.matchPlayers && typeof p.matchPlayers === 'object' ? (p.matchPlayers as MatchPlayers) : null,
      extraTime: p.providerStatus === 'AET' || p.providerStatus === 'PEN',
    }, { live: isLiveStaffMarket(p.marketKey), options });
  }

  /** Decides a ticket once its legs allow it, and pays winnings/refunds exactly once. */
  async settleTicket(ticketId: number, opts: { forceVoid?: boolean; voidReason?: string } = {}): Promise<boolean> {
    const settled = await this.db.transaction(async (tx) => {
      const [t] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).for('update');
      if (!t || t.status !== 'open') return null;
      const legRows = await tx
        .select({ result: ticketSelections.result, oddsMilli: ticketSelections.oddsMilli, comboGroup: ticketSelections.comboGroup, comboOddsMilli: ticketSelections.comboOddsMilli, voidReason: ticketSelections.voidReason })
        .from(ticketSelections)
        .where(eq(ticketSelections.ticketId, ticketId));
      // Postponement rule: a match was removed for not starting in time, so the winnings are reduced.
      const deductBp = legRows.some((l) => l.result === 'void' && l.voidReason?.endsWith(POSTPONED_MARK)) ? this.settings.betting.postponedDeductionBp : 0;
      const afterRule = (cents: number) => cents - Math.floor((cents * deductBp) / 10_000);
      // A COMBINED selection settles as one unit at its combined price.
      const legs = ticketUnits(legRows);
      const outcome = opts.forceVoid ? ({ status: 'void', payoutCents: t.stakeCents } as const) : evaluateTicket(t.stakeCents, legs);
      if (outcome.status === 'open') {
        // A leg was voided (e.g. postponed) but others are still running: drop it from the
        // accumulator and recalculate the remaining odds and potential payout.
        const live = legs.filter((l) => l.result !== 'void').map((l) => l.oddsMilli);
        const split = t.freeBetId || t.bonusStake
          ? splitFreeBetWinnings(t.stakeCents, payoutCents(t.stakeCents, live))
          : potentialPayout(t.stakeCents, live);
        const capped = t.bonusStake && t.bonusMaxWinCents ? Math.min(split.payoutCents, t.bonusMaxWinCents) : split.payoutCents;
        const potential = afterRule(capped);
        await tx
          .update(tickets)
          .set({ totalOddsMilli: combinedOddsMilli(live), potentialPayoutCents: potential, potentialGrossCents: split.grossCents })
          .where(eq(tickets.id, ticketId));
        return null;
      }

      // Winning tickets pay the full stake × odds: BetProStar takes nothing from winnings.
      // Free bets and bonus tickets: the stake isn't returned, only (all of) the net winnings.
      const isFree = t.freeBetId !== null || t.bonusStake;
      const split =
        outcome.status === 'won'
          ? isFree
            ? splitFreeBetWinnings(t.stakeCents, outcome.payoutCents)
            : splitWinnings(t.stakeCents, outcome.payoutCents)
          : null;
      // Bonus ticket: never more than its maximum win (shown to the player before they bet).
      const capExcess = split && t.bonusStake && t.bonusMaxWinCents ? Math.max(0, split.payoutCents - t.bonusMaxWinCents) : 0;
      // Void free-bet / bonus ticket: nothing is paid; the free bet or bonus money is given back instead (below).
      const beforeRule = split ? split.payoutCents - capExcess : isFree ? 0 : outcome.payoutCents;
      // Only winnings are reduced (a ticket whose every match was removed gets its stake back in full).
      const paid = outcome.status === 'won' ? afterRule(beforeRule) : beforeRule;
      const postponedDeduction = beforeRule - paid;
      const credited = paid;
      const wonLegs = legs.filter((l) => l.result === 'won').map((l) => l.oddsMilli);

      await tx
        .update(tickets)
        .set({
          status: outcome.status,
          payoutCents: paid,
          grossPayoutCents: split?.grossCents ?? null,
          commissionCents: null,
          postponedDeductionCents: postponedDeduction > 0 ? postponedDeduction : null,
          ...(outcome.status === 'won' ? { totalOddsMilli: combinedOddsMilli(wonLegs) } : {}),
          settledAt: new Date(),
          voidReason: opts.voidReason ?? null,
        })
        .where(eq(tickets.id, ticketId));
      if (opts.forceVoid) {
        await tx.update(ticketSelections).set({ result: 'void', settledAt: new Date() }).where(and(eq(ticketSelections.ticketId, ticketId), eq(ticketSelections.result, 'pending')));
      }
      if (isFree && outcome.status === 'void' && t.freeBetId) {
        // Free bet returned if it hasn't expired in the meantime.
        const [fb] = await tx.select({ expiresAt: freeBets.expiresAt }).from(freeBets).where(eq(freeBets.id, t.freeBetId));
        await tx
          .update(freeBets)
          .set({ status: fb && fb.expiresAt > new Date() ? 'available' : 'expired', usedTicketId: null, usedAt: null })
          .where(eq(freeBets.id, t.freeBetId));
      }
      if (t.bonusStake && outcome.status === 'void') {
        // The bonus stake goes back to the bonus account (until it would have expired).
        await this.bonus.refund(tx, t.userId, t.stakeCents, ticketId, t.bonusExpiresAt);
      }
      // Winning bonus ticket while a wagering bonus is open (e.g. 100% deposit bonus): the winnings stay
      // in the bonus account, locked until wagering is complete.
      const locked = outcome.status === 'won' && t.bonusStake && paid > 0 ? await this.bonus.lockWinnings(tx, t.userId, paid, ticketId) : false;
      if (credited > 0 && !locked) {
        const playerAcc = await this.wallet.playerAccountId(t.userId, tx);
        const house = await this.wallet.systemAccountId('house', tx);
        // Each movement has a unique reference per ticket, so it can never be posted twice.
        await this.wallet.post(tx, {
          kind: outcome.status === 'void' ? 'refund' : 'payout',
          reference: `${outcome.status === 'void' ? 'refund' : 'payout'}:ticket:${ticketId}${t.settlementVersion ? `:v${t.settlementVersion}` : ''}`,
          description: outcome.status === 'void' ? `Refund for void ticket #${ticketId}` : `Winnings from ${t.bonusStake ? 'bonus ' : isFree ? 'free bet ' : ''}ticket #${ticketId}`,
          legs: [
            { accountId: house, amountCents: -credited },
            { accountId: playerAcc, amountCents: credited },
          ],
        });
      }
      // Won or lost tickets count towards an open wagering bonus (if they meet the bonus ticket rules).
      const wagering =
        outcome.status === 'won' || outcome.status === 'lost'
          ? await this.bonus.recordWagering(tx, {
              id: ticketId,
              userId: t.userId,
              stakeCents: t.stakeCents,
              placedAt: t.placedAt,
              freeBetId: t.freeBetId,
              status: outcome.status,
              unitOddsMilli: legs.filter((l) => l.result !== 'void').map((l) => l.oddsMilli),
            })
          : null;
      return { status: outcome.status, userId: t.userId, paid, isFree, bonus: t.bonusStake, stakeCents: t.stakeCents, locked, releasedCents: wagering?.releasedCents ?? null };
    });
    if (!settled) return false;
    if (settled.status === 'void') await this.commission.onTicketVoided(String(ticketId));
    this.logger.log(`Ticket #${ticketId} settled: ${settled.status}`);
    // Tell the player (on their Notifications page and as a push). Losses are not announced.
    if (settled.status === 'won')
      await this.notifications.notifyUser(
        settled.userId,
        'ticket_won',
        `Ticket #${ticketId} won!`,
        settled.locked ? `${formatUsd(settled.paid)} is in your bonus account until your bonus wagering is complete.` : `${formatUsd(settled.paid)} has been added to your balance.`,
        settled.locked ? '/bonuses' : '/my-bets?status=won',
      );
    if (settled.releasedCents !== null)
      await this.notifications.notifyUser(
        settled.userId,
        'bonus',
        'Bonus wagering complete',
        settled.releasedCents > 0 ? `${formatUsd(settled.releasedCents)} from your bonus has moved to your main balance and can be withdrawn.` : 'Your bonus wagering is complete.',
        '/wallet',
      );
    else if (settled.status === 'void')
      await this.notifications.notifyUser(
        settled.userId,
        'ticket_void',
        `Ticket #${ticketId} was voided`,
        settled.bonus ? `Your bonus stake of ${formatUsd(settled.stakeCents)} is back in your bonus account.` : settled.isFree ? 'Your free bet is available to use again.' : `Your stake of ${formatUsd(settled.paid)} has been refunded.`,
        '/my-bets',
      );
    return true;
  }

  /**
   * One losing match refund: pays (total odds ÷ 25) ÷ losing match odds, in dollars, on a lost
   * ticket with total odds above 25.00 and exactly one losing match, once all its matches are decided.
   * Paid at most once per ticket (unique ledger reference + refund_cents set in the same transaction).
   */
  async applyOneLossRefund(ticketId: number): Promise<number | null> {
    const s = this.settings.betting;
    if (!s.oneLossRefundEnabled) return null;
    const paid = await this.db.transaction(async (tx) => {
      const [t] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).for('update');
      if (!t || t.status !== 'lost' || t.refundCents !== null) return null;
      const legRows = await tx
        .select({ result: ticketSelections.result, oddsMilli: ticketSelections.oddsMilli, comboGroup: ticketSelections.comboGroup, comboOddsMilli: ticketSelections.comboOddsMilli })
        .from(ticketSelections)
        .where(eq(ticketSelections.ticketId, ticketId));
      const r = oneLossRefund(ticketUnits(legRows), t.stakeCents, t.freeBetId !== null || t.bonusStake, {
        enabled: s.oneLossRefundEnabled,
        minOddsMilli: s.oneLossMinOddsMilli,
        divisorMilli: s.oneLossDivisorMilli,
        minStakeCents: s.oneLossMinStakeCents,
        maxRefundCents: s.oneLossMaxRefundCents,
      });
      if (!r.eligible) return null;
      await tx.update(tickets).set({ refundCents: r.refundCents, refundedAt: new Date() }).where(eq(tickets.id, ticketId));
      await this.wallet.post(tx, {
        kind: 'refund',
        reference: `oneloss:ticket:${ticketId}${t.settlementVersion ? `:v${t.settlementVersion}` : ''}`,
        description: `One losing match refund on ticket #${ticketId} (odds ${(r.totalOddsMilli / 1000).toFixed(2)}, lost at ${(r.losingOddsMilli / 1000).toFixed(2)})`,
        legs: [
          { accountId: await this.wallet.systemAccountId('house', tx), amountCents: -r.refundCents },
          { accountId: await this.wallet.playerAccountId(t.userId, tx), amountCents: r.refundCents },
        ],
      });
      return { userId: t.userId, cents: r.refundCents };
    });
    if (!paid) return null;
    this.logger.log(`Ticket #${ticketId}: one losing match refund ${paid.cents}c`);
    await this.notifications.notifyUser(
      paid.userId,
      'ticket_refund',
      `Ticket #${ticketId}: one match refund`,
      `Only one match lost on your ticket, so ${formatUsd(paid.cents)} has been added to your balance.`,
      '/my-bets?status=lost',
    );
    return paid.cents;
  }

  /** One losing match refunds paid, for staff: totals (all time, last 7 days) and the latest refunds. */
  /**
   * Markets that need a result from staff: finished matches (past the settle delay) with tickets
   * still waiting, because no verified data decides them (corners without statistics, a missing
   * half-time score…). Oldest first. They stay pending until settled: nothing is voided by default.
   */
  async staffMarketsToSettle(limit: number) {
    const home = alias(teams, 'home');
    const away = alias(teams, 'away');
    const rows = await this.db
      .select({
        marketId: markets.id,
        marketName: markets.name,
        eventId: events.id,
        startsAt: events.startsAt,
        competition: competitions.name,
        homeName: home.name,
        awayName: away.name,
        homeScore: events.regulationHomeScore,
        awayScore: events.regulationAwayScore,
        htHome: events.halftimeHomeScore,
        htAway: events.halftimeAwayScore,
      })
      .from(markets)
      .innerJoin(events, eq(events.id, markets.eventId))
      .innerJoin(competitions, eq(competitions.id, events.competitionId))
      .innerJoin(home, eq(home.id, events.homeTeamId))
      .innerJoin(away, eq(away.id, events.awayTeamId))
      .where(
        and(
          or(
            and(eq(events.status, 'finished'), or(isNull(events.finishedAt), lte(events.finishedAt, new Date(Date.now() - this.config.SETTLE_DELAY_MINUTES * 60_000 - 60_000)))),
            // No result from the feed STUCK_HOURS after kick-off (it stopped during the match).
            and(eq(events.status, 'live'), lt(events.startsAt, new Date(Date.now() - STUCK_HOURS * 3_600_000))),
          ),
          sql`exists (select 1 from ticket_selections ts join selections s on s.id = ts.selection_id join tickets t on t.id = ts.ticket_id where s.market_id = "markets"."id" and ts.result = 'pending' and t.status = 'open')`,
        ),
      )
      .orderBy(events.startsAt, markets.id)
      .limit(limit);
    const ids = rows.map((r) => r.marketId);
    const sels = ids.length
      ? await this.db
          .select({
            id: selections.id,
            marketId: selections.marketId,
            name: selections.name,
            odds: selections.odds,
            staffResult: selections.staffResult,
            pending: sql<number>`(select count(*)::int from ticket_selections ts join tickets t on t.id = ts.ticket_id where ts.selection_id = "selections"."id" and ts.result = 'pending' and t.status = 'open')`,
          })
          .from(selections)
          .where(inArray(selections.marketId, ids))
          .orderBy(selections.sortOrder, selections.id)
      : [];
    return {
      data: rows.map((r) => ({
        marketId: r.marketId,
        market: withTeams(r.marketName, r.homeName, r.awayName),
        eventId: r.eventId,
        match: `${r.homeName} vs ${r.awayName}`,
        competition: r.competition,
        startsAt: r.startsAt.toISOString(),
        score: r.homeScore === null || r.awayScore === null ? null : `${r.homeScore}-${r.awayScore}`,
        halfTime: r.htHome === null || r.htAway === null ? null : `${r.htHome}-${r.htAway}`,
        selections: sels
          .filter((x) => x.marketId === r.marketId)
          .map((x) => ({ id: x.id, name: withTeams(x.name, r.homeName, r.awayName), odds: Number(x.odds), staffResult: x.staffResult, pendingBets: Number(x.pending) })),
      })),
    };
  }

  /**
   * Staff enter the result of a staff market: every option must be marked won, lost or void, once.
   * Tickets are then settled straight away.
   */
  async setStaffResults(marketId: number, results: { selectionId: number; result: SelectionOutcome }[], adminId: number) {
    const [m] = await this.db
      .select({ key: markets.key, status: events.status, startsAt: events.startsAt })
      .from(markets)
      .innerJoin(events, eq(events.id, markets.eventId))
      .where(eq(markets.id, marketId));
    if (!m) throw new NotFoundException('Market not found');
    const stuck = m.status === 'live' && m.startsAt.getTime() < Date.now() - STUCK_HOURS * 3_600_000;
    if (m.status !== 'finished' && !stuck) throw new ConflictException({ message: 'Enter the result once the match has finished', reason: 'not_finished' });
    const options = await this.db.select({ id: selections.id, staffResult: selections.staffResult }).from(selections).where(eq(selections.marketId, marketId));
    if (options.some((o) => o.staffResult !== null)) throw new ConflictException({ message: 'The result of this market was already entered', reason: 'already_settled' });
    const given = new Map(results.map((r) => [r.selectionId, r.result]));
    if (given.size !== results.length || options.length !== given.size || options.some((o) => !given.has(o.id)))
      throw new BadRequestException({ message: 'Mark every option of the market as won, lost or void', reason: 'incomplete' });
    const at = new Date();
    await this.db.transaction(async (tx) => {
      for (const o of options) {
        const done = await tx
          .update(selections)
          .set({ staffResult: given.get(o.id)!, staffResultAt: at, staffResultBy: adminId })
          .where(and(eq(selections.id, o.id), sql`${selections.staffResult} is null`))
          .returning({ id: selections.id });
        // Someone else entered it at the same moment: keep theirs.
        if (!done.length) throw new ConflictException({ message: 'The result of this market was already entered', reason: 'already_settled' });
      }
    });
    return this.settlePending();
  }

  /* ---------------- corrections ---------------- */

  /**
   * Changes the result of one settled (or pending) selection, with a recorded reason, and
   * recalculates its ticket: what the ticket paid is taken back and it is settled again with the
   * corrected result (new ledger references, so nothing is ever paid twice). Used by staff (review)
   * and automatically when the official result is corrected by the feed.
   */
  async correctSelection(
    ticketSelectionId: number,
    result: SelectionOutcome,
    reason: string,
    by: { adminId?: number; source: 'correction' | 'feed_correction'; data?: Record<string, unknown> },
  ): Promise<{ changed: boolean; ticketId: number; status: string; manualBonusCheck?: boolean }> {
    const [ts] = await this.db.select().from(ticketSelections).where(eq(ticketSelections.id, ticketSelectionId));
    if (!ts) throw new NotFoundException({ message: 'Selection not found', reason: 'not_found' });
    const outcome = await this.db.transaction(async (tx) => {
      const [t] = await tx.select().from(tickets).where(eq(tickets.id, ts.ticketId)).for('update');
      if (!t) throw new NotFoundException({ message: 'Ticket not found', reason: 'not_found' });
      if (t.status === 'cashed_out') throw new ConflictException({ message: 'This ticket was cashed out: its result is final', reason: 'cashed_out' });
      const [cur] = await tx.select({ result: ticketSelections.result }).from(ticketSelections).where(eq(ticketSelections.id, ticketSelectionId)).for('update');
      if (cur!.result === result) return { changed: false, ticketId: t.id, status: t.status };
      // A bonus ticket whose earlier result moved bonus money (bonus returned, or winnings locked in
      // the bonus account) is corrected and recorded, but its bonus account is adjusted by staff.
      const manualBonusCheck = t.bonusStake && (t.status === 'void' || t.status === 'won');
      if (t.status !== 'open' && !manualBonusCheck) {
        // Take back everything this ticket put in the player's main balance (winnings, refunds,
        // one-loss refund, earlier corrections), then reopen it under a new version.
        const back = await tx.execute<{ cents: string }>(sql`
          select coalesce(sum(e.amount_cents), 0) as cents
          from ledger_transactions lt
          join ledger_entries e on e.transaction_id = lt.id
          join wallet_accounts a on a.id = e.account_id
          where a.kind = 'player' and a.user_id = ${t.userId}
            and (lt.reference like ${`payout:ticket:${t.id}`} or lt.reference like ${`payout:ticket:${t.id}:v%`}
              or lt.reference like ${`refund:ticket:${t.id}`} or lt.reference like ${`refund:ticket:${t.id}:v%`}
              or lt.reference like ${`oneloss:ticket:${t.id}`} or lt.reference like ${`oneloss:ticket:${t.id}:v%`}
              or lt.reference like ${`correction:ticket:${t.id}:%`})`);
        const credited = Number(back[0]?.cents ?? 0);
        const version = t.settlementVersion + 1;
        if (credited !== 0) {
          await this.wallet.post(tx, {
            kind: 'correction',
            reference: `correction:ticket:${t.id}:v${version}`,
            description: `Settlement corrected on ticket #${t.id}: ${reason}`.slice(0, 200),
            adminId: by.adminId,
            allowNegative: true,
            legs: [
              { accountId: await this.wallet.playerAccountId(t.userId, tx), amountCents: -credited },
              { accountId: await this.wallet.systemAccountId('house', tx), amountCents: credited },
            ],
          });
        }
        // A free bet given back when the ticket was void is used again by the reopened ticket.
        if (t.freeBetId && t.status === 'void') {
          const used = await tx
            .update(freeBets)
            .set({ status: 'used', usedTicketId: t.id, usedAt: new Date() })
            .where(and(eq(freeBets.id, t.freeBetId), sql`${freeBets.usedTicketId} is null`))
            .returning({ id: freeBets.id });
          if (!used.length) throw new ConflictException({ message: 'The free bet of this void ticket was used again since: correct it by hand', reason: 'free_bet_reused' });
        }
        await tx
          .update(tickets)
          .set({ status: 'open', payoutCents: null, grossPayoutCents: null, postponedDeductionCents: null, settledAt: null, refundCents: null, refundedAt: null, settlementVersion: version })
          .where(eq(tickets.id, t.id));
      }
      await tx
        .update(ticketSelections)
        .set({ result, voidReason: result === 'void' ? `Corrected: ${reason}`.slice(0, 120) : null, settledAt: new Date() })
        .where(eq(ticketSelections.id, ticketSelectionId));
      await tx.insert(settlementHistory).values({
        ticketSelectionId,
        ticketId: t.id,
        eventId: ts.eventId,
        result,
        previousResult: cur!.result,
        source: by.source,
        reason: reason.slice(0, 300),
        data: { ...(by.data ?? {}), ...(manualBonusCheck ? { bonusAccountToCheck: true } : {}) },
        adminId: by.adminId ?? null,
      });
      return { changed: true, ticketId: t.id, status: t.status, manualBonusCheck, userId: t.userId };
    });
    if (!outcome.changed) return outcome;
    if (!outcome.manualBonusCheck) {
      await this.settleTicket(outcome.ticketId);
      await this.applyOneLossRefund(outcome.ticketId);
    }
    const [after] = await this.db.select({ status: tickets.status, userId: tickets.userId }).from(tickets).where(eq(tickets.id, outcome.ticketId));
    if (outcome.status !== 'open') {
      await this.notifications.notifyUser(after!.userId, 'ticket_corrected', `Ticket #${outcome.ticketId} corrected`, `A result on this ticket was corrected (${reason}). It is now ${after!.status === 'open' ? 'waiting for other matches' : after!.status}.`.slice(0, 500), '/my-bets');
    }
    this.logger.log(`Ticket #${outcome.ticketId}: selection ${ticketSelectionId} corrected to ${result} (${by.source})`);
    return { changed: true, ticketId: outcome.ticketId, status: after!.status, manualBonusCheck: outcome.manualBonusCheck || undefined };
  }

  /**
   * After the feed sends a finished match again, re-check every selection that was settled from
   * the data (score or statistics): if the official data now gives another result, correct it.
   * Nothing changes when the new data cannot decide the selection.
   */
  async recheckEvent(eventId: number): Promise<number> {
    const [e] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!e || e.status !== 'finished' || e.regulationHomeScore === null || e.regulationAwayScore === null) return 0;
    const ft = { home: e.regulationHomeScore, away: e.regulationAwayScore };
    const ht = e.halftimeHomeScore !== null && e.halftimeAwayScore !== null ? { home: e.halftimeHomeScore, away: e.halftimeAwayScore } : null;
    const rows = await this.db
      .select({ id: ticketSelections.id, result: ticketSelections.result, key: markets.key, marketId: markets.id, label: selections.label, marketName: markets.name, selectionName: selections.name, staffResult: selections.staffResult })
      .from(ticketSelections)
      .innerJoin(selections, eq(selections.id, ticketSelections.selectionId))
      .innerJoin(markets, eq(markets.id, selections.marketId))
      .where(and(eq(ticketSelections.eventId, eventId), inArray(ticketSelections.result, ['won', 'lost', 'void', 'half_won', 'half_lost'])));
    let corrected = 0;
    for (const row of rows) {
      // Only selections the data decided (not staff results, match rules or earlier corrections).
      const [last] = await this.db.select({ source: settlementHistory.source }).from(settlementHistory).where(eq(settlementHistory.ticketSelectionId, row.id)).orderBy(desc(settlementHistory.id)).limit(1);
      if (!last || (last.source !== 'score' && last.source !== 'statistics' && last.source !== 'feed_correction') || row.staffResult) continue;
      let now: SelectionOutcome | null;
      const r = settleMarket(row.key, row.label, ft, ht);
      if (r === 'staff') {
        now = await this.autoResult({ ...e, marketId: row.marketId, marketName: row.marketName, selectionName: row.selectionName, marketKey: row.key }, ft, ht);
      } else now = r === 'needs_ht' ? null : r;
      if (!now || now === row.result) continue;
      await this.correctSelection(row.id, now, `Official result corrected (now ${ft.home}-${ft.away}${ht ? `, HT ${ht.home}-${ht.away}` : ''})`, {
        source: 'feed_correction',
        data: { score: `${ft.home}-${ft.away}`, halfTime: ht ? `${ht.home}-${ht.away}` : null, ...(r === 'staff' ? { statistics: e.matchStats } : {}) },
      });
      corrected++;
    }
    return corrected;
  }

  /** A ticket's selections with every settlement decision (for staff review). */
  async settlementReview(ticketId: number) {
    const [t] = await this.db.select().from(tickets).where(eq(tickets.id, ticketId));
    if (!t) throw new NotFoundException({ message: 'Ticket not found', reason: 'not_found' });
    const legs = await this.db
      .select({
        id: ticketSelections.id,
        eventId: ticketSelections.eventId,
        eventName: ticketSelections.eventName,
        marketName: ticketSelections.marketName,
        selectionName: ticketSelections.selectionName,
        oddsMilli: ticketSelections.oddsMilli,
        result: ticketSelections.result,
        voidReason: ticketSelections.voidReason,
        comboGroup: ticketSelections.comboGroup,
        startsAt: events.startsAt,
        eventStatus: events.status,
        providerStatus: events.providerStatus,
        minute: events.elapsedMinutes,
        homeScore: events.homeScore,
        awayScore: events.awayScore,
        halftimeHomeScore: events.halftimeHomeScore,
        halftimeAwayScore: events.halftimeAwayScore,
        competitionName: competitions.name,
        countryName: competitions.countryName,
      })
      .from(ticketSelections)
      .innerJoin(events, eq(events.id, ticketSelections.eventId))
      .innerJoin(competitions, eq(competitions.id, events.competitionId))
      .where(eq(ticketSelections.ticketId, ticketId))
      .orderBy(ticketSelections.id);
    const [player] = await this.db.select({ phone: users.phone, name: users.fullName }).from(users).where(eq(users.id, t.userId));
    const history = await this.db
      .select({ id: settlementHistory.id, ticketSelectionId: settlementHistory.ticketSelectionId, result: settlementHistory.result, previousResult: settlementHistory.previousResult, source: settlementHistory.source, reason: settlementHistory.reason, data: settlementHistory.data, adminEmail: adminUsers.email, createdAt: settlementHistory.createdAt })
      .from(settlementHistory)
      .leftJoin(adminUsers, eq(adminUsers.id, settlementHistory.adminId))
      .where(eq(settlementHistory.ticketId, ticketId))
      .orderBy(settlementHistory.id);
    return {
      ticket: {
        id: t.id,
        userId: t.userId,
        playerPhone: player?.phone ?? null,
        playerName: player?.name ?? null,
        status: t.status,
        stakeCents: t.stakeCents,
        totalOdds: t.totalOddsMilli / 1000,
        potentialPayoutCents: t.potentialPayoutCents,
        payoutCents: t.payoutCents,
        refundCents: t.refundCents,
        postponedDeductionCents: t.postponedDeductionCents,
        voidReason: t.voidReason,
        placedAt: t.placedAt.toISOString(),
        settledAt: t.settledAt?.toISOString() ?? null,
        settlementVersion: t.settlementVersion,
        bonusStake: t.bonusStake,
        freeBetId: t.freeBetId,
      },
      selections: legs.map((l) => ({ ...l, startsAt: l.startsAt.toISOString(), odds: l.oddsMilli / 1000, history: history.filter((h) => h.ticketSelectionId === l.id).map((h) => ({ ...h, createdAt: h.createdAt.toISOString() })) })),
    };
  }

  /** A player removes a settled ticket from their own list (it stays in every record and for staff). */
  async hideTicket(userId: number, ticketId: number) {
    const [t] = await this.db.select({ status: tickets.status, hidden: tickets.hiddenByPlayerAt }).from(tickets).where(and(eq(tickets.id, ticketId), eq(tickets.userId, userId)));
    if (!t) throw new NotFoundException({ message: 'Ticket not found', reason: 'not_found' });
    if (t.status === 'open') throw new ConflictException({ message: 'An open ticket can’t be deleted. Wait until it is settled.', reason: 'open' });
    if (!t.hidden) await this.db.update(tickets).set({ hiddenByPlayerAt: new Date() }).where(eq(tickets.id, ticketId));
    return { id: ticketId, deleted: true };
  }

  async oneLossRefundReport(limit: number) {
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const [[all], [week], rows] = await Promise.all([
      this.db.select({ n: count(), sum: sql<number>`coalesce(sum(${tickets.refundCents}), 0)::bigint` }).from(tickets).where(sql`${tickets.refundCents} is not null`),
      this.db
        .select({ n: count(), sum: sql<number>`coalesce(sum(${tickets.refundCents}), 0)::bigint` })
        .from(tickets)
        .where(and(sql`${tickets.refundCents} is not null`, sql`${tickets.refundedAt} >= ${weekAgo.toISOString()}`)),
      this.db
        .select({ id: tickets.id, userId: tickets.userId, phone: users.phone, stakeCents: tickets.stakeCents, totalOddsMilli: tickets.totalOddsMilli, refundCents: tickets.refundCents, refundedAt: tickets.refundedAt })
        .from(tickets)
        .innerJoin(users, eq(users.id, tickets.userId))
        .where(sql`${tickets.refundCents} is not null`)
        .orderBy(desc(tickets.refundedAt), desc(tickets.id))
        .limit(limit),
    ]);
    return {
      allTime: { count: Number(all!.n), totalCents: Number(all!.sum) },
      last7Days: { count: Number(week!.n), totalCents: Number(week!.sum) },
      data: rows.map((r) => ({ ...r, totalOdds: r.totalOddsMilli / 1000, totalOddsMilli: undefined, refundedAt: r.refundedAt?.toISOString() ?? null })),
    };
  }

  /** Staff cancel an open ticket (e.g. palpable error): stake refunded, agent commission reversed. */
  async voidTicket(ticketId: number, reason: string): Promise<void> {
    const [t] = await this.db.select({ status: tickets.status }).from(tickets).where(eq(tickets.id, ticketId));
    if (!t) throw new NotFoundException('Ticket not found');
    if (t.status !== 'open') throw new ConflictException({ message: 'Only open tickets can be voided', reason: 'not_open' });
    await this.settleTicket(ticketId, { forceVoid: true, voidReason: reason });
  }


  /* ---------------- reading ---------------- */

  private async withLegs<T extends { id: number }>(rows: T[]) {
    if (rows.length === 0) return [];
    const legs = await this.db
      .select({
        ticketId: ticketSelections.ticketId,
        eventName: ticketSelections.eventName,
        marketName: ticketSelections.marketName,
        selectionName: ticketSelections.selectionName,
        oddsMilli: ticketSelections.oddsMilli,
        comboGroup: ticketSelections.comboGroup,
        comboOddsMilli: ticketSelections.comboOddsMilli,
        result: ticketSelections.result,
        voidReason: ticketSelections.voidReason,
        startsAt: events.startsAt,
        eventStatus: events.status,
        homeScore: events.homeScore,
        awayScore: events.awayScore,
        halftimeHomeScore: events.halftimeHomeScore,
        halftimeAwayScore: events.halftimeAwayScore,
        regulationHomeScore: events.regulationHomeScore,
        regulationAwayScore: events.regulationAwayScore,
        minute: events.elapsedMinutes,
        competitionName: competitions.name,
        countryName: competitions.countryName,
        marketKey: markets.key,
        label: selections.label,
        staffResult: selections.staffResult,
      })
      .from(ticketSelections)
      .innerJoin(events, eq(events.id, ticketSelections.eventId))
      .innerJoin(competitions, eq(competitions.id, events.competitionId))
      .innerJoin(selections, eq(selections.id, ticketSelections.selectionId))
      .innerJoin(markets, eq(markets.id, selections.marketId))
      .where(inArray(ticketSelections.ticketId, rows.map((r) => r.id)))
      .orderBy(ticketSelections.id);
    return rows.map((r) => ({
      ...r,
      selections: legs
        .filter((l) => l.ticketId === r.id)
        .map(({ ticketId: _t, startsAt, comboOddsMilli, ...l }) => ({ ...l, odds: l.oddsMilli / 1000, comboOdds: comboOddsMilli === null ? null : comboOddsMilli / 1000, startsAt: startsAt.toISOString() })),
    }));
  }

  private ticketColumns = {
    id: tickets.id,
    userId: tickets.userId,
    stakeCents: tickets.stakeCents,
    totalOddsMilli: tickets.totalOddsMilli,
    potentialPayoutCents: tickets.potentialPayoutCents,
    potentialGrossCents: tickets.potentialGrossCents,
    freeBetId: tickets.freeBetId,
    bonusStake: tickets.bonusStake,
    status: tickets.status,
    payoutCents: tickets.payoutCents,
    grossPayoutCents: tickets.grossPayoutCents,
    commissionCents: tickets.commissionCents,
    postponedDeductionCents: tickets.postponedDeductionCents,
    placedAt: tickets.placedAt,
    settledAt: tickets.settledAt,
    voidReason: tickets.voidReason,
    refundCents: tickets.refundCents,
  };

  private serialize<T extends { placedAt: Date; settledAt: Date | null; totalOddsMilli: number }>(r: T) {
    return { ...r, totalOdds: r.totalOddsMilli / 1000, placedAt: r.placedAt.toISOString(), settledAt: r.settledAt?.toISOString() ?? null };
  }

  async ticket(userId: number | null, ticketId: number) {
    const [row] = await this.db
      .select(this.ticketColumns)
      .from(tickets)
      .where(and(eq(tickets.id, ticketId), userId === null ? undefined : eq(tickets.userId, userId)));
    if (!row) throw new NotFoundException('Ticket not found');
    const [withLegs] = await this.withLegs([this.serialize(row)]);
    return withLegs!;
  }

  async list(filter: { userId?: number; userIds?: number[]; status?: 'open' | 'won' | 'lost' | 'void' | 'cashed_out' | 'cancelled_free'; from?: Date | null; to?: Date | null; hideRemoved?: boolean }, page: number, pageSize: number) {
    const where = and(
      // The player's own list leaves out tickets they removed (staff and agents still see them).
      filter.hideRemoved ? isNull(tickets.hiddenByPlayerAt) : undefined,
      filter.userId !== undefined ? eq(tickets.userId, filter.userId) : undefined,
      filter.userIds ? inArray(tickets.userId, filter.userIds.length ? filter.userIds : [-1]) : undefined,
      filter.status === 'cancelled_free'
        ? sql`${tickets.status} = 'void' and (${tickets.freeBetId} is not null or ${tickets.bonusStake}) and ${tickets.voidReason} like 'Cancelled: withdrawal%'`
        : filter.status
          ? eq(tickets.status, filter.status)
          : undefined,
      filter.from ? sql`${tickets.placedAt} >= ${filter.from.toISOString()}` : undefined,
      filter.to ? sql`${tickets.placedAt} < ${filter.to.toISOString()}` : undefined,
    );
    const [rows, [total]] = await Promise.all([
      this.db.select(this.ticketColumns).from(tickets).where(where).orderBy(desc(tickets.id)).limit(pageSize).offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(tickets).where(where),
    ]);
    return { data: await this.withLegs(rows.map((r) => this.serialize(r))), total: Number(total!.n), page, pageSize };
  }
}

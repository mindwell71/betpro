import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  alias,
  and,
  freeBets,
  lt,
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
  tickets,
  type DbHandle,
} from '@betpro/db';
import { decidedByScore, liveLock, combinedOddsMilli, evaluateTicket, formatUsd, payoutCents, potentialPayoutAfterCommission, settleSelection, splitFreeBetWinnings, splitWinnings, toOddsMilli } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { WalletService } from '../wallet/wallet.service';
import { CommissionService } from '../agents/commission.service';
import { SettingsService } from '../settings/settings.module';
import { NotificationsService } from '../notifications/notifications.service';

export interface PlaceTicketInput {
  selections: { selectionId: number; odds: number }[];
  stakeCents: number;
  /** Accept automatically if a price has gone UP since the player added it. */
  acceptHigherOdds: boolean;
  clientRequestId: string;
  /** Use this free bet as the stake (stakeCents must equal its amount). */
  freeBetId?: number;
}

class OddsChanged extends HttpException {
  constructor(changes: { selectionId: number; odds: number | null }[]) {
    super(
      { message: 'Some odds have changed. Please review your bet slip.', reason: 'odds_changed', changes },
      HttpStatus.CONFLICT,
    );
  }
}

@Injectable()
export class BettingService {
  private readonly logger = new Logger('Betting');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(CommissionService) private readonly commission: CommissionService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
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
      houseCommissionBp: s.houseCommissionBp,
      postponedVoidHours: s.postponedVoidHours,
      maxSelections: s.maxSelections,
      bettingEnabled: s.bettingEnabled,
      liveBettingEnabled: s.liveBettingEnabled,
    };
  }

  /* ---------------- placing ---------------- */

  /** Checks every selection is still bettable at the price the player saw. */
  private async validateLegs(input: PlaceTicketInput) {
    const ids = input.selections.map((s) => s.selectionId);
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
        homeScore: events.homeScore,
        awayScore: events.awayScore,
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
      .where(inArray(selections.id, ids));

    const byId = new Map(rows.map((r) => [r.selectionId, r]));
    const now = Date.now();
    const changes: { selectionId: number; odds: number | null }[] = [];
    const legs: { row: (typeof rows)[number]; oddsMilli: number }[] = [];
    const seenEvents = new Set<number>();

    for (const s of input.selections) {
      const r = byId.get(s.selectionId);
      const preMatch = r?.status === 'scheduled' && r.startsAt.getTime() > now;
      // Live: refused while prices are locked (goal just scored, late in the match, extra time,
      // feed paused...) and for markets the score has already decided.
      const liveOk = r?.status === 'live' && liveLock(r, this.settings.betting, new Date(now)) === null && !decidedByScore(r.marketKey, r.homeScore, r.awayScore);
      const bettable = r && r.selectionOpen && r.marketOpen && (preMatch || liveOk) && r.sportActive && r.competitionActive;
      if (!r || !bettable) {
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
    if (changes.length > 0) throw new OddsChanged(changes);
    return legs;

  }


  async place(userId: number, input: PlaceTicketInput) {
    const L = this.limits();
    if (!L.bettingEnabled) throw new BadRequestException({ message: 'Betting is paused for a short while. Please try again later.', reason: 'betting_paused' });
    const ids = input.selections.map((s) => s.selectionId);
    if (ids.length === 0) throw new BadRequestException({ message: 'Add at least one selection', reason: 'empty_slip' });
    if (ids.length > L.maxSelections) throw new BadRequestException({ message: `At most ${L.maxSelections} selections per ticket`, reason: 'too_many_selections' });
    if (new Set(ids).size !== ids.length) throw new BadRequestException({ message: 'The same selection appears twice', reason: 'duplicate_selection' });
    if (!input.freeBetId && input.stakeCents < L.minStakeCents) throw new BadRequestException({ message: `The minimum stake is ${formatUsd(L.minStakeCents)}`, reason: 'stake_too_low' });
    if (!input.freeBetId && input.stakeCents > L.maxStakeCents) throw new BadRequestException({ message: `The maximum stake is ${formatUsd(L.maxStakeCents)}`, reason: 'stake_too_high' });

    // Same request sent twice (double tap / retry): return the ticket that was already placed.
    const [existing] = await this.db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.userId, userId), eq(tickets.clientRequestId, input.clientRequestId)));
    if (existing) return this.ticket(userId, existing.id);

    let legs = await this.validateLegs(input);
    if (legs.some((l) => l.row.status === 'live') && this.settings.betting.liveBetDelaySeconds > 0) {
      // Live bet delay: wait, then re-check prices and suspensions before accepting, so nobody
      // can bet on something that already happened on the pitch.
      await new Promise((r) => setTimeout(r, this.settings.betting.liveBetDelaySeconds * 1000));
      const again = await this.validateLegs({ ...input, acceptHigherOdds: false, selections: legs.map((l) => ({ selectionId: l.row.selectionId, odds: l.oddsMilli / 1000 })) });
      legs = again;
    }
    const oddsList = legs.map((l) => l.oddsMilli);
    // The commission rate is fixed on the ticket now; later changes in the admin panel don't affect it.
    const commissionBp = this.settings.betting.houseCommissionBp;
    // What the customer would receive: stake + 60% of net winnings (BetProStar keeps 40%).
    // Free bets: the stake isn't returned, so only 60% of the net winnings.
    const split = input.freeBetId
      ? splitFreeBetWinnings(input.stakeCents, payoutCents(input.stakeCents, oddsList), commissionBp)
      : potentialPayoutAfterCommission(input.stakeCents, oddsList, commissionBp);
    const potential = split.payoutCents;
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
              : combinedOddsMilli(oddsList) < fb.minOddsMilli
                ? `This free bet needs total odds of at least ${(fb.minOddsMilli / 1000).toFixed(2)}`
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
          commissionBp,
        })
        .returning({ id: tickets.id });
      await tx.insert(ticketSelections).values(
        legs.map((l) => ({
          ticketId: t!.id,
          selectionId: l.row.selectionId,
          eventId: l.row.eventId,
          oddsMilli: l.oddsMilli,
          eventStartsAt: l.row.startsAt,
          eventName: `${l.row.homeName} vs ${l.row.awayName}`,
          marketName: l.row.marketName,
          selectionName: l.row.label === '1' ? l.row.homeName : l.row.label === '2' ? l.row.awayName : l.row.selectionName,
        })),
      );
      if (input.freeBetId) {
        await tx.update(freeBets).set({ status: 'used', usedTicketId: t!.id, usedAt: new Date() }).where(eq(freeBets.id, input.freeBetId));
        return t!.id; // no money leaves the wallet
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

    // Agent commission is paid on real-money stakes only, not on free bets.
    if (!input.freeBetId) await this.commission.onTicketPlaced({ customerId: userId, ticketId: String(ticketId), stakeCents: input.stakeCents });
    this.logger.log(`Ticket #${ticketId} placed by user ${userId}: ${input.stakeCents}c on ${legs.length} selection(s)`);
    return this.ticket(userId, ticketId);
  }

  /* ---------------- settling ---------------- */

  /**
   * Settles every pending selection whose match is finished or cancelled, voids selections whose
   * match has not started within POSTPONED_VOID_HOURS (2 h) of the kick-off time at which the bet
   * was placed, then re-evaluates every ticket touched. Safe to run repeatedly.
   */
  async settlePending(): Promise<{ selections: number; tickets: number; postponedVoids: number }> {
    const notStartedCutoff = new Date(Date.now() - this.settings.betting.postponedVoidHours * 3_600_000);
    const noResultCutoff = new Date(Date.now() - this.config.NO_RESULT_VOID_HOURS * 3_600_000);
    const pending = await this.db
      .select({
        id: ticketSelections.id,
        ticketId: ticketSelections.ticketId,
        status: events.status,
        betKickoff: ticketSelections.eventStartsAt,
        home: events.regulationHomeScore,
        away: events.regulationAwayScore,
        marketKey: markets.key,
        label: selections.label,
      })
      .from(ticketSelections)
      .innerJoin(events, eq(events.id, ticketSelections.eventId))
      .innerJoin(selections, eq(selections.id, ticketSelections.selectionId))
      .innerJoin(markets, eq(markets.id, selections.marketId))
      .where(
        and(
          eq(ticketSelections.result, 'pending'),
          or(
            inArray(events.status, ['finished', 'cancelled']),
            // Postponed (or simply never kicked off): not started 2 h after the bet's kick-off time.
            and(inArray(events.status, ['scheduled', 'postponed']), lt(ticketSelections.eventStartsAt, notStartedCutoff)),
            // Started but still no official result days later (frozen feed): void so tickets never hang.
            and(eq(events.status, 'live'), lt(ticketSelections.eventStartsAt, noResultCutoff)),
          ),
        ),
      );

    const touched = new Set<number>();
    let settledSelections = 0;
    let postponedVoids = 0;
    for (const p of pending) {
      let result: 'won' | 'lost' | 'void';
      let voidReason: string | null = null;
      if (p.status === 'cancelled') {
        result = 'void';
        voidReason = 'Match cancelled';
      } else if (p.status === 'scheduled' || p.status === 'postponed') {
        result = 'void';
        voidReason = `Match not started within ${this.settings.betting.postponedVoidHours} hours (postponed)`;
        postponedVoids++;
      } else if ((p.home === null || p.away === null) && p.betKickoff < noResultCutoff) {
        result = 'void';
        voidReason = 'No official result received';
      } else if (p.home === null || p.away === null) continue; // finished but no final score yet: wait
      else result = settleSelection(p.marketKey, p.label, p.home, p.away);
      const updated = await this.db
        .update(ticketSelections)
        .set({ result, voidReason, settledAt: new Date() })
        .where(and(eq(ticketSelections.id, p.id), eq(ticketSelections.result, 'pending')))
        .returning({ id: ticketSelections.id });
      if (updated.length) {
        settledSelections++;
        touched.add(p.ticketId);
      }
    }

    let settledTickets = 0;
    for (const id of touched) if (await this.settleTicket(id)) settledTickets++;
    return { selections: settledSelections, tickets: settledTickets, postponedVoids };
  }

  /** Decides a ticket once its legs allow it, and pays winnings/refunds exactly once. */
  async settleTicket(ticketId: number, opts: { forceVoid?: boolean; voidReason?: string } = {}): Promise<boolean> {
    const settled = await this.db.transaction(async (tx) => {
      const [t] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).for('update');
      if (!t || t.status !== 'open') return null;
      const legs = await tx.select({ result: ticketSelections.result, oddsMilli: ticketSelections.oddsMilli }).from(ticketSelections).where(eq(ticketSelections.ticketId, ticketId));
      const outcome = opts.forceVoid ? ({ status: 'void', payoutCents: t.stakeCents } as const) : evaluateTicket(t.stakeCents, legs);
      if (outcome.status === 'open') {
        // A leg was voided (e.g. postponed) but others are still running: drop it from the
        // accumulator and recalculate the remaining odds and potential payout.
        const live = legs.filter((l) => l.result !== 'void').map((l) => l.oddsMilli);
        const split = t.freeBetId
          ? splitFreeBetWinnings(t.stakeCents, payoutCents(t.stakeCents, live), t.commissionBp)
          : potentialPayoutAfterCommission(t.stakeCents, live, t.commissionBp);
        await tx
          .update(tickets)
          .set({ totalOddsMilli: combinedOddsMilli(live), potentialPayoutCents: split.payoutCents, potentialGrossCents: split.grossCents })
          .where(eq(tickets.id, ticketId));
        return null;
      }

      // Winning tickets: BetProStar keeps 40% of NET winnings; the stake is never touched.
      // Lost and void tickets pay no commission.
      const isFree = t.freeBetId !== null;
      const split =
        outcome.status === 'won'
          ? isFree
            ? splitFreeBetWinnings(t.stakeCents, outcome.payoutCents, t.commissionBp)
            : splitWinnings(t.stakeCents, outcome.payoutCents, t.commissionBp)
          : null;
      // Void free-bet ticket: nothing is paid; the free bet is given back instead (below).
      const paid = split ? split.payoutCents : isFree ? 0 : outcome.payoutCents;
      // Money credited before the commission entry: gross for cash tickets, net winnings for free bets.
      const credited = split ? (isFree ? split.netWinningsCents : split.grossCents) : paid;
      const wonLegs = legs.filter((l) => l.result === 'won').map((l) => l.oddsMilli);

      await tx
        .update(tickets)
        .set({
          status: outcome.status,
          payoutCents: paid,
          grossPayoutCents: split?.grossCents ?? null,
          commissionCents: split?.commissionCents ?? null,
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
      if (credited > 0) {
        const playerAcc = await this.wallet.playerAccountId(t.userId, tx);
        const house = await this.wallet.systemAccountId('house', tx);
        // Each movement has a unique reference per ticket, so it can never be posted twice.
        await this.wallet.post(tx, {
          kind: outcome.status === 'void' ? 'refund' : 'payout',
          reference: `${outcome.status === 'void' ? 'refund' : 'payout'}:ticket:${ticketId}`,
          description: outcome.status === 'void' ? `Refund for void ticket #${ticketId}` : `Winnings from ${isFree ? 'free bet ' : ''}ticket #${ticketId}`,
          legs: [
            { accountId: house, amountCents: -credited },
            { accountId: playerAcc, amountCents: credited },
          ],
        });
        if (split && split.commissionCents > 0) {
          await this.wallet.post(tx, {
            kind: 'commission',
            reference: `commission:ticket:${ticketId}`,
            description: `BetProStar commission (${t.commissionBp / 100}% of net winnings ${formatUsd(split.netWinningsCents)}) on ticket #${ticketId}`,
            legs: [
              { accountId: playerAcc, amountCents: -split.commissionCents },
              { accountId: house, amountCents: split.commissionCents },
            ],
          });
        }
      }
      return { status: outcome.status, userId: t.userId, paid, isFree };
    });
    if (!settled) return false;
    if (settled.status === 'void') await this.commission.onTicketVoided(String(ticketId));
    this.logger.log(`Ticket #${ticketId} settled: ${settled.status}`);
    // Tell the player (on their Notifications page and as a push). Losses are not announced.
    if (settled.status === 'won')
      await this.notifications.notifyUser(settled.userId, 'ticket_won', `Ticket #${ticketId} won!`, `${formatUsd(settled.paid)} has been added to your balance.`, '/my-bets?status=won');
    else if (settled.status === 'void')
      await this.notifications.notifyUser(
        settled.userId,
        'ticket_void',
        `Ticket #${ticketId} was voided`,
        settled.isFree ? 'Your free bet is available to use again.' : `Your stake of ${formatUsd(settled.paid)} has been refunded.`,
        '/my-bets',
      );
    return true;
  }

  /** Staff cancel an open ticket (e.g. palpable error): stake refunded, commission reversed. */
  async voidTicket(ticketId: number, reason: string): Promise<void> {
    const [t] = await this.db.select({ status: tickets.status }).from(tickets).where(eq(tickets.id, ticketId));
    if (!t) throw new NotFoundException('Ticket not found');
    if (t.status !== 'open') throw new ConflictException({ message: 'Only open tickets can be voided', reason: 'not_open' });
    await this.settleTicket(ticketId, { forceVoid: true, voidReason: reason });
  }

  /** BetProStar's commission on winning tickets, for the admin "Company commission" page. */
  async houseCommission(from: Date | null, to: Date | null, page: number, pageSize: number) {
    const where = and(
      eq(tickets.status, 'won'),
      from ? sql`${tickets.settledAt} >= ${from.toISOString()}` : undefined,
      to ? sql`${tickets.settledAt} < ${to.toISOString()}` : undefined,
    );
    const [[totals], rows, [count_]] = await Promise.all([
      this.db
        .select({
          tickets: sql<number>`count(*)::int`,
          stake: sql<number>`coalesce(sum(${tickets.stakeCents}), 0)::bigint`,
          gross: sql<number>`coalesce(sum(${tickets.grossPayoutCents}), 0)::bigint`,
          commission: sql<number>`coalesce(sum(${tickets.commissionCents}), 0)::bigint`,
          paid: sql<number>`coalesce(sum(${tickets.payoutCents}), 0)::bigint`,
        })
        .from(tickets)
        .where(where),
      this.db
        .select({
          id: tickets.id,
          userId: tickets.userId,
          stakeCents: tickets.stakeCents,
          grossPayoutCents: tickets.grossPayoutCents,
          commissionCents: tickets.commissionCents,
          payoutCents: tickets.payoutCents,
          settledAt: tickets.settledAt,
        })
        .from(tickets)
        .where(where)
        .orderBy(desc(tickets.settledAt), desc(tickets.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(tickets).where(where),
    ]);
    return {
      totals: {
        winningTickets: Number(totals!.tickets),
        stakeCents: Number(totals!.stake),
        grossCents: Number(totals!.gross),
        netWinningsCents: Number(totals!.gross) - Number(totals!.stake),
        commissionCents: Number(totals!.commission),
        paidCents: Number(totals!.paid),
      },
      ratePercent: this.settings.betting.houseCommissionBp / 100,
      data: rows.map((r) => ({ ...r, netWinningsCents: (r.grossPayoutCents ?? 0) - r.stakeCents, settledAt: r.settledAt?.toISOString() ?? null })),
      total: Number(count_!.n),
      page,
      pageSize,
    };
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
        result: ticketSelections.result,
        voidReason: ticketSelections.voidReason,
        startsAt: events.startsAt,
        eventStatus: events.status,
        homeScore: events.homeScore,
        awayScore: events.awayScore,
      })
      .from(ticketSelections)
      .innerJoin(events, eq(events.id, ticketSelections.eventId))
      .where(inArray(ticketSelections.ticketId, rows.map((r) => r.id)))
      .orderBy(ticketSelections.id);
    return rows.map((r) => ({
      ...r,
      selections: legs
        .filter((l) => l.ticketId === r.id)
        .map(({ ticketId: _t, startsAt, ...l }) => ({ ...l, odds: l.oddsMilli / 1000, startsAt: startsAt.toISOString() })),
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
    status: tickets.status,
    payoutCents: tickets.payoutCents,
    grossPayoutCents: tickets.grossPayoutCents,
    commissionCents: tickets.commissionCents,
    placedAt: tickets.placedAt,
    settledAt: tickets.settledAt,
    voidReason: tickets.voidReason,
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

  async list(filter: { userId?: number; userIds?: number[]; status?: 'open' | 'won' | 'lost' | 'void' | 'cashed_out'; from?: Date | null; to?: Date | null }, page: number, pageSize: number) {
    const where = and(
      filter.userId !== undefined ? eq(tickets.userId, filter.userId) : undefined,
      filter.userIds ? inArray(tickets.userId, filter.userIds.length ? filter.userIds : [-1]) : undefined,
      filter.status ? eq(tickets.status, filter.status) : undefined,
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

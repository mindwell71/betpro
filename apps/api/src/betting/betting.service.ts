import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  alias,
  and,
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
import { combinedOddsMilli, evaluateTicket, formatUsd, payoutCents, settleSelection, toOddsMilli } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { WalletService } from '../wallet/wallet.service';
import { CommissionService } from '../agents/commission.service';

export interface PlaceTicketInput {
  selections: { selectionId: number; odds: number }[];
  stakeCents: number;
  /** Accept automatically if a price has gone UP since the player added it. */
  acceptHigherOdds: boolean;
  clientRequestId: string;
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
  ) {}

  private get db() {
    return this.handle.db;
  }

  limits() {
    return {
      minStakeCents: this.config.BET_MIN_STAKE_CENTS,
      maxStakeCents: this.config.BET_MAX_STAKE_CENTS,
      maxPayoutCents: this.config.BET_MAX_PAYOUT_CENTS,
      maxSelections: this.config.BET_MAX_SELECTIONS,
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
      const liveOk =
        r?.status === 'live' && this.config.LIVE_BETTING_ENABLED && r.liveOddsUpdatedAt !== null && now - r.liveOddsUpdatedAt.getTime() <= this.config.LIVE_ODDS_MAX_AGE_SECONDS * 1000;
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
    const ids = input.selections.map((s) => s.selectionId);
    if (ids.length === 0) throw new BadRequestException({ message: 'Add at least one selection', reason: 'empty_slip' });
    if (ids.length > L.maxSelections) throw new BadRequestException({ message: `At most ${L.maxSelections} selections per ticket`, reason: 'too_many_selections' });
    if (new Set(ids).size !== ids.length) throw new BadRequestException({ message: 'The same selection appears twice', reason: 'duplicate_selection' });
    if (input.stakeCents < L.minStakeCents) throw new BadRequestException({ message: `The minimum stake is ${formatUsd(L.minStakeCents)}`, reason: 'stake_too_low' });
    if (input.stakeCents > L.maxStakeCents) throw new BadRequestException({ message: `The maximum stake is ${formatUsd(L.maxStakeCents)}`, reason: 'stake_too_high' });

    // Same request sent twice (double tap / retry): return the ticket that was already placed.
    const [existing] = await this.db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.userId, userId), eq(tickets.clientRequestId, input.clientRequestId)));
    if (existing) return this.ticket(userId, existing.id);

    let legs = await this.validateLegs(input);
    if (legs.some((l) => l.row.status === 'live') && this.config.LIVE_BET_DELAY_SECONDS > 0) {
      // Live bet delay: wait, then re-check prices and suspensions before accepting, so nobody
      // can bet on something that already happened on the pitch.
      await new Promise((r) => setTimeout(r, this.config.LIVE_BET_DELAY_SECONDS * 1000));
      const again = await this.validateLegs({ ...input, acceptHigherOdds: false, selections: legs.map((l) => ({ selectionId: l.row.selectionId, odds: l.oddsMilli / 1000 })) });
      legs = again;
    }
    const oddsList = legs.map((l) => l.oddsMilli);
    const potential = payoutCents(input.stakeCents, oddsList);
    if (potential > L.maxPayoutCents) {
      throw new BadRequestException({
        message: `The maximum win per ticket is ${formatUsd(L.maxPayoutCents)}. Lower your stake.`,
        reason: 'max_payout_exceeded',
        maxPayoutCents: L.maxPayoutCents,
      });
    }

    const ticketId = await this.db.transaction(async (tx) => {
      const [t] = await tx
        .insert(tickets)
        .values({
          userId,
          stakeCents: input.stakeCents,
          totalOddsMilli: combinedOddsMilli(oddsList),
          potentialPayoutCents: potential,
          clientRequestId: input.clientRequestId,
        })
        .returning({ id: tickets.id });
      await tx.insert(ticketSelections).values(
        legs.map((l) => ({
          ticketId: t!.id,
          selectionId: l.row.selectionId,
          eventId: l.row.eventId,
          oddsMilli: l.oddsMilli,
          eventName: `${l.row.homeName} vs ${l.row.awayName}`,
          marketName: l.row.marketName,
          selectionName: l.row.label === '1' ? l.row.homeName : l.row.label === '2' ? l.row.awayName : l.row.selectionName,
        })),
      );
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

    await this.commission.onTicketPlaced({ customerId: userId, ticketId: String(ticketId), stakeCents: input.stakeCents });
    this.logger.log(`Ticket #${ticketId} placed by user ${userId}: ${input.stakeCents}c on ${legs.length} selection(s)`);
    return this.ticket(userId, ticketId);
  }

  /* ---------------- settling ---------------- */

  /**
   * Settles every pending selection on finished or cancelled events, then every ticket they
   * belong to. Safe to run repeatedly (the worker calls it on a schedule and after each sync).
   */
  async settlePending(): Promise<{ selections: number; tickets: number }> {
    const pending = await this.db
      .select({
        id: ticketSelections.id,
        ticketId: ticketSelections.ticketId,
        status: events.status,
        home: events.regulationHomeScore,
        away: events.regulationAwayScore,
        marketKey: markets.key,
        label: selections.label,
      })
      .from(ticketSelections)
      .innerJoin(events, eq(events.id, ticketSelections.eventId))
      .innerJoin(selections, eq(selections.id, ticketSelections.selectionId))
      .innerJoin(markets, eq(markets.id, selections.marketId))
      .where(and(eq(ticketSelections.result, 'pending'), inArray(events.status, ['finished', 'cancelled'])));

    const touched = new Set<number>();
    let settledSelections = 0;
    for (const p of pending) {
      let result: 'won' | 'lost' | 'void';
      if (p.status === 'cancelled') result = 'void';
      else if (p.home === null || p.away === null) continue; // finished but no final score yet: wait
      else result = settleSelection(p.marketKey, p.label, p.home, p.away);
      const updated = await this.db
        .update(ticketSelections)
        .set({ result, settledAt: new Date() })
        .where(and(eq(ticketSelections.id, p.id), eq(ticketSelections.result, 'pending')))
        .returning({ id: ticketSelections.id });
      if (updated.length) {
        settledSelections++;
        touched.add(p.ticketId);
      }
    }

    let settledTickets = 0;
    for (const id of touched) if (await this.settleTicket(id)) settledTickets++;
    return { selections: settledSelections, tickets: settledTickets };
  }

  /** Decides a ticket once its legs allow it, and pays winnings/refunds exactly once. */
  async settleTicket(ticketId: number, opts: { forceVoid?: boolean; voidReason?: string } = {}): Promise<boolean> {
    const settled = await this.db.transaction(async (tx) => {
      const [t] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).for('update');
      if (!t || t.status !== 'open') return null;
      const legs = await tx.select({ result: ticketSelections.result, oddsMilli: ticketSelections.oddsMilli }).from(ticketSelections).where(eq(ticketSelections.ticketId, ticketId));
      const outcome = opts.forceVoid ? ({ status: 'void', payoutCents: t.stakeCents } as const) : evaluateTicket(t.stakeCents, legs);
      if (outcome.status === 'open') return null;

      await tx
        .update(tickets)
        .set({ status: outcome.status, payoutCents: outcome.payoutCents, settledAt: new Date(), voidReason: opts.voidReason ?? null })
        .where(eq(tickets.id, ticketId));
      if (opts.forceVoid) {
        await tx.update(ticketSelections).set({ result: 'void', settledAt: new Date() }).where(and(eq(ticketSelections.ticketId, ticketId), eq(ticketSelections.result, 'pending')));
      }
      if (outcome.payoutCents > 0) {
        const playerAcc = await this.wallet.playerAccountId(t.userId, tx);
        const house = await this.wallet.systemAccountId('house', tx);
        await this.wallet.post(tx, {
          kind: outcome.status === 'void' ? 'refund' : 'payout',
          reference: `${outcome.status === 'void' ? 'refund' : 'payout'}:ticket:${ticketId}`,
          description: outcome.status === 'void' ? `Refund for void ticket #${ticketId}` : `Winnings from ticket #${ticketId}`,
          legs: [
            { accountId: house, amountCents: -outcome.payoutCents },
            { accountId: playerAcc, amountCents: outcome.payoutCents },
          ],
        });
      }
      return outcome.status;
    });
    if (settled === 'void') await this.commission.onTicketVoided(String(ticketId));
    if (settled) this.logger.log(`Ticket #${ticketId} settled: ${settled}`);
    return settled !== null;
  }

  /** Staff cancel an open ticket (e.g. palpable error): stake refunded, commission reversed. */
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
        result: ticketSelections.result,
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
    status: tickets.status,
    payoutCents: tickets.payoutCents,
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

  async list(filter: { userId?: number; userIds?: number[]; status?: 'open' | 'won' | 'lost' | 'void'; from?: Date | null; to?: Date | null }, page: number, pageSize: number) {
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

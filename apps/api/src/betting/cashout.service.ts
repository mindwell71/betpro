import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, eq, events, markets, selections, ticketSelections, tickets, type DbHandle } from '@betpro/db';
import { cashoutOffer, decidedByScore, isStaffMarket, formatUsd, liveLock, settleSelection, toOddsMilli, type CashoutLeg } from '@betpro/shared';
import { DB } from '../db/db.module';
import { SettingsService } from '../settings/settings.module';
import { WalletService } from '../wallet/wallet.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FraudService } from '../fraud/fraud.service';

export type CashoutQuote = { available: true; amountCents: number } | { available: false; reason: string };

/**
 * Cash out: pay a player now for an open ticket, instead of waiting for the result.
 * Always in BetProStar's favour (see cashoutOffer) and refused whenever anything is not
 * perfectly normal: a locked or suspended price, a goal just scored, late in the match,
 * extra time, a stale feed, a lost selection, a free bet, or cash out switched off.
 */
@Injectable()
export class CashoutService {
  private readonly logger = new Logger('Cashout');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(FraudService) private readonly fraud: FraudService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** The current offer for a ticket (null userId = staff). */
  async quote(userId: number | null, ticketId: number): Promise<CashoutQuote & { live?: boolean }> {
    const s = this.settings.betting;
    if (!s.cashoutEnabled || !s.bettingEnabled) return { available: false, reason: 'Cash out is not available right now' };
    const [t] = await this.db.select().from(tickets).where(and(eq(tickets.id, ticketId), userId === null ? undefined : eq(tickets.userId, userId)));
    if (!t) throw new NotFoundException('Ticket not found');
    if (t.status !== 'open') return { available: false, reason: 'This ticket is already settled' };
    if (t.freeBetId !== null) return { available: false, reason: 'Cash out is not available on free bets' };
    if (t.bonusStake) return { available: false, reason: 'Cash out is not available on bonus tickets' };

    const legs = await this.db
      .select({
        result: ticketSelections.result,
        comboGroup: ticketSelections.comboGroup,
        selectionOpen: selections.open,
        odds: selections.odds,
        label: selections.label,
        marketOpen: markets.open,
        marketKey: markets.key,
        status: events.status,
        startsAt: events.startsAt,
        providerStatus: events.providerStatus,
        elapsedMinutes: events.elapsedMinutes,
        liveOddsUpdatedAt: events.liveOddsUpdatedAt,
        scoreChangedAt: events.scoreChangedAt,
        redCardAt: events.redCardAt,
        homeScore: events.homeScore,
        awayScore: events.awayScore,
      })
      .from(ticketSelections)
      .innerJoin(selections, eq(selections.id, ticketSelections.selectionId))
      .innerJoin(markets, eq(markets.id, selections.marketId))
      .innerJoin(events, eq(events.id, ticketSelections.eventId))
      .where(eq(ticketSelections.ticketId, ticketId));

    // COMBINED selections are priced from pre-match odds only, so they can't be valued fairly once matches start.
    if (legs.some((l) => l.comboGroup !== null)) return { available: false, reason: 'Cash out is not available on COMBINED bets' };
    // Staff markets have no live prices to value them by.
    if (legs.some((l) => l.result === 'pending' && isStaffMarket(l.marketKey))) return { available: false, reason: 'Cash out is not available on tickets with More markets picks' };
    const paused = { available: false as const, reason: 'Cash out is paused for a moment' };
    const now = new Date();
    const state: CashoutLeg[] = [];
    let live = false;
    for (const l of legs) {
      if (l.result === 'won') state.push({ state: 'won' });
      else if (l.result === 'void') state.push({ state: 'void' });
      else if (l.result === 'lost') return { available: false, reason: 'A selection on this ticket has lost' };
      else if (l.status === 'live') {
        live = true;
        if (liveLock(l, s, now)) return paused;
        // Already decided by the score: lost means the ticket is lost; won counts as certain.
        if (decidedByScore(l.marketKey, l.homeScore, l.awayScore)) {
          const outcome = settleSelection(l.marketKey, l.label, l.homeScore!, l.awayScore!);
          if (outcome === 'lost') return { available: false, reason: 'A selection on this ticket has lost' };
          state.push({ state: 'won' });
          continue;
        }
        if (!l.marketOpen || !l.selectionOpen) return paused;
        state.push({ state: 'pending', oddsNowMilli: toOddsMilli(Number(l.odds)) });
      } else if (l.status === 'scheduled' && l.startsAt > now) {
        if (!l.marketOpen || !l.selectionOpen) return paused;
        state.push({ state: 'pending', oddsNowMilli: toOddsMilli(Number(l.odds)) });
      } else {
        // Kicked off without live data, finished awaiting the result, postponed...: wait.
        return paused;
      }
    }
    const amount = cashoutOffer(t.potentialPayoutCents, state, s.cashoutMarginBp);
    return amount === null ? { available: false, reason: 'Cash out is not available for this ticket' } : { available: true, amountCents: amount, live };
  }

  /**
   * Accept an offer. Checked again (after the live bet delay for live tickets); if the offer went
   * down or anything locked in the meantime, nothing is paid and the player sees why.
   */
  async cashout(userId: number, ticketId: number, acceptedCents: number) {
    await this.fraud.assertNotFrozen(userId);
    const first = await this.quote(userId, ticketId);
    if (!first.available) throw new ConflictException({ message: first.reason, reason: 'cashout_unavailable' });
    if (first.amountCents < acceptedCents) throw new ConflictException({ message: `The cash-out offer changed to ${formatUsd(first.amountCents)}`, reason: 'cashout_changed', amountCents: first.amountCents });
    if (first.live && this.settings.betting.liveBetDelaySeconds > 0) await new Promise((r) => setTimeout(r, this.settings.betting.liveBetDelaySeconds * 1000));
    const again = await this.quote(userId, ticketId);
    if (!again.available) throw new ConflictException({ message: again.reason, reason: 'cashout_unavailable' });
    if (again.amountCents < acceptedCents) throw new ConflictException({ message: `The cash-out offer changed to ${formatUsd(again.amountCents)}`, reason: 'cashout_changed', amountCents: again.amountCents });
    // Never more than the player accepted, even if the offer went up meanwhile.
    const pay = Math.min(acceptedCents, again.amountCents);

    await this.db.transaction(async (tx) => {
      const [t] = await tx.select().from(tickets).where(and(eq(tickets.id, ticketId), eq(tickets.userId, userId))).for('update');
      if (!t || t.status !== 'open') throw new ConflictException({ message: 'This ticket is already settled', reason: 'cashout_unavailable' });
      await tx.update(tickets).set({ status: 'cashed_out', payoutCents: pay, settledAt: new Date() }).where(eq(tickets.id, ticketId));
      await this.wallet.post(tx, {
        kind: 'cashout',
        reference: `cashout:ticket:${ticketId}`,
        description: `Cash out of ticket #${ticketId}`,
        legs: [
          { accountId: await this.wallet.systemAccountId('house', tx), amountCents: -pay },
          { accountId: await this.wallet.playerAccountId(userId, tx), amountCents: pay },
        ],
      });
    });
    this.logger.log(`Ticket #${ticketId} cashed out for ${pay}c`);
    await this.notifications.notifyUser(userId, 'cashout', `Ticket #${ticketId} cashed out`, `${formatUsd(pay)} has been added to your balance.`, '/my-bets');
    return { ticketId, amountCents: pay, balanceCents: await this.wallet.balanceCents(userId) };
  }
}

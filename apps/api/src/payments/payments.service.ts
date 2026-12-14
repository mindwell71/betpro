import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { and, count, desc, eq, freeBets, inArray, lt, or, isNull, payments, sql, users, withdrawals, type DbHandle } from '@betpro/db';
import { formatUsd, mobileMoneyNumber, PAYMENT_METHOD_INFO, type PaymentMethod } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { SettingsService } from '../settings/settings.module';
import { SecretsService } from '../secrets/secrets.service';
import { WalletService } from '../wallet/wallet.service';
import { BonusService } from '../wallet/bonus.service';
import { CommissionService } from '../agents/commission.service';
import { PromotionsService } from '../promotions/promotions.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FraudService, frozenError } from '../fraud/fraud.service';

const MAX_PENDING_WITHDRAWALS = 3;

type WithdrawalRow = typeof withdrawals.$inferSelect;

/**
 * Ledger references (unique, so a movement is never applied twice). They include the record's
 * creation time as well as its id, so ids reused after a database restore can't collide.
 */
const withdrawalRef = (step: 'hold' | 'paid' | 'rejected', w: Pick<WithdrawalRow, 'id' | 'createdAt'>) => `withdrawal:${step}:${w.id}-${w.createdAt.getTime()}`;

/**
 * EcoCash withdrawal requests: the amount is held at once and staff send it, then approve.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(SecretsService) private readonly secrets: SecretsService,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(CommissionService) private readonly commission: CommissionService,
    @Inject(PromotionsService) private readonly promotions: PromotionsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(BonusService) private readonly bonus: BonusService,
    @Inject(FraudService) private readonly fraud: FraudService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** Posts a ledger movement that must happen exactly now: a reference already used is an error (the whole change is rolled back). */
  private async mustPost(tx: Parameters<WalletService['post']>[0], t: Parameters<WalletService['post']>[1]) {
    const r = await this.wallet.post(tx, t);
    if (r.duplicate) throw new ConflictException({ message: 'This money movement was already recorded. Please refresh and try again.', reason: 'duplicate_movement' });
    return r;
  }

  /** Limits for the withdraw screen. Deposits are manual EcoCash (see manual-deposits). */
  options() {
    const s = this.settings.betting;
    return { withdrawalsEnabled: s.withdrawalsEnabled, minWithdrawalCents: s.minWithdrawalCents, maxWithdrawalCents: s.maxWithdrawalCents };
  }

  /* ---------------- withdrawals ---------------- */

  private withdrawalView(w: typeof withdrawals.$inferSelect) {
    return {
      id: w.id,
      fullName: w.fullName,
      ecocashNumber: w.ecocashNumber,
      amountCents: w.amountCents,
      feeCents: w.feeCents,
      forfeitedCents: w.forfeitedCents,
      status: w.status,
      note: w.status === 'rejected' ? w.adminNote : null,
      createdAt: w.createdAt.toISOString(),
      decidedAt: w.decidedAt?.toISOString() ?? null,
    };
  }

  /**
   * Withdrawal conditions since the player's last withdrawal (all time if none):
   * - a fee when they received free bets and bet less than withdrawalTurnoverBp of what they
   *   deposited with their own money (stops "deposit, take the free bets, withdraw the deposit");
   * - with withdrawalForfeitsFreeBets, unused free bets are cancelled and free-bet winnings still in
   *   the main balance are taken back (up to the balance).
   */
  private async withdrawalTerms(userId: number, db: NonNullable<Parameters<WalletService['playerAccountId']>[1]> = this.db) {
    const s = this.settings.betting;
    const account = await this.wallet.playerAccountId(userId, db);
    const [last] = await db
      .select({ at: withdrawals.createdAt })
      .from(withdrawals)
      .where(and(eq(withdrawals.userId, userId), inArray(withdrawals.status, ['pending', 'paid'])))
      .orderBy(desc(withdrawals.createdAt))
      .limit(1);
    const since = (last?.at ?? new Date(0)).toISOString();
    const [m] = await db.execute<{ deposits: string; staked: string; balance: string }>(sql`
      select
        coalesce(sum(case when lt.kind = 'deposit' and e.amount_cents > 0 then e.amount_cents else 0 end), 0) as deposits,
        coalesce(-sum(case when lt.kind in ('stake', 'refund') then e.amount_cents else 0 end), 0) as staked,
        (select balance_cents from wallet_accounts where id = ${account}) as balance
      from ledger_entries e join ledger_transactions lt on lt.id = e.transaction_id
      where e.account_id = ${account} and e.created_at > ${since}`);
    const depositsCents = Number(m!.deposits);
    const stakedCents = Math.max(0, Number(m!.staked));
    const balanceCents = Number(m!.balance ?? 0);
    const [got] = await db.select({ n: count() }).from(freeBets).where(and(eq(freeBets.userId, userId), sql`${freeBets.createdAt} > ${since}`));
    const gotFreeBets = Number(got?.n ?? 0) > 0;
    const neededCents = gotFreeBets && s.withdrawalTurnoverBp > 0 && s.withdrawalFeeBp > 0 && depositsCents > 0 ? Math.ceil((depositsCents * s.withdrawalTurnoverBp) / 10_000) : 0;
    const feeApplies = stakedCents < neededCents;

    let freeBetIds: number[] = [];
    let freeBetsCents = 0;
    let winnings: { ticketId: number; cents: number }[] = [];
    if (s.withdrawalForfeitsFreeBets) {
      const fb = await db.select({ id: freeBets.id, amountCents: freeBets.amountCents }).from(freeBets).where(and(eq(freeBets.userId, userId), eq(freeBets.status, 'available')));
      freeBetIds = fb.map((f) => f.id);
      freeBetsCents = fb.reduce((a, f) => a + f.amountCents, 0);
      // Everything a free-bet ticket put into (or took from) the main balance: payouts, cash outs,
      // corrections and earlier take-backs all reference "<kind>:ticket:<id>".
      const rows = await db.execute<{ ticket_id: string; cents: string }>(sql`
        select t.id as ticket_id, sum(x.amount_cents) as cents
        from (
          select substring(lt.reference from '^[a-z]+:ticket:([0-9]+)')::bigint as ticket_id, e.amount_cents
          from ledger_entries e join ledger_transactions lt on lt.id = e.transaction_id
          where e.account_id = ${account} and e.created_at > ${since} and lt.reference ~ '^[a-z]+:ticket:[0-9]+(:|$)'
        ) x join tickets t on t.id = x.ticket_id
        where t.user_id = ${userId} and t.free_bet_id is not null
        group by t.id having sum(x.amount_cents) > 0
        order by t.id`);
      let room = Math.max(0, balanceCents);
      for (const r of rows) {
        const cents = Math.min(Number(r.cents), room);
        if (cents <= 0) break;
        winnings.push({ ticketId: Number(r.ticket_id), cents });
        room -= cents;
      }
    }
    const winningsCents = winnings.reduce((a, w) => a + w.cents, 0);
    // EcoCash deposits still being checked (and what was won with them) cannot be withdrawn yet.
    const [lk] = await db.execute<{ s: string }>(sql`select coalesce(sum(locked_cents), 0) as s from manual_deposits where user_id = ${userId} and status = 'pending'`);
    const lockedCents = Number(lk?.s ?? 0);
    return {
      lockedCents,
      depositsCents,
      stakedCents,
      neededCents,
      leftToBetCents: Math.max(0, neededCents - stakedCents),
      feeBp: feeApplies ? s.withdrawalFeeBp : 0,
      turnoverBp: s.withdrawalTurnoverBp,
      freeBetIds,
      freeBetsCents,
      winnings,
      winningsCents,
      /** The most that can be asked for after free-bet winnings are taken back. */
      availableCents: Math.max(0, balanceCents - winningsCents - lockedCents),
    };
  }

  /** For the withdraw screen: what a withdrawal would cost right now. */
  async withdrawalCheck(userId: number) {
    const t = await this.withdrawalTerms(userId);
    return {
      depositsCents: t.depositsCents,
      stakedCents: t.stakedCents,
      neededCents: t.neededCents,
      leftToBetCents: t.leftToBetCents,
      feePercent: t.feeBp / 100,
      turnoverPercent: t.turnoverBp / 100,
      freeBets: t.freeBetIds.length,
      freeBetsCents: t.freeBetsCents,
      freeBetWinningsCents: t.winningsCents,
      lockedCents: t.lockedCents,
      availableCents: t.availableCents,
    };
  }

  /** A player asks to be paid to EcoCash. The amount leaves their balance now (held) until staff decide. */
  async requestWithdrawal(userId: number, input: { fullName: string; ecocash: string; amountUsd: number; clientRequestId: string; cancelBonus?: boolean; acceptTerms?: boolean }) {
    const s = this.settings.betting;
    if (!s.withdrawalsEnabled) throw new ServiceUnavailableException({ message: 'Withdrawals are paused right now. Please try again later.', reason: 'withdrawals_disabled' });
    const amountCents = Math.round(input.amountUsd * 100);
    if (amountCents < s.minWithdrawalCents) throw new BadRequestException({ message: `The minimum withdrawal is ${formatUsd(s.minWithdrawalCents)}`, reason: 'amount_too_low' });
    if (amountCents > s.maxWithdrawalCents) throw new BadRequestException({ message: `The maximum withdrawal is ${formatUsd(s.maxWithdrawalCents)}`, reason: 'amount_too_high' });
    const number = mobileMoneyNumber(input.ecocash, 'ecocash');
    if (!number) throw new BadRequestException({ message: 'Enter a valid EcoCash number (077… or 078…)', reason: 'bad_phone' });
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, userId));
    if (u?.status !== 'active') throw new BadRequestException({ message: 'Your account must be verified before you can withdraw', reason: 'not_active' });

    const existing = await this.db.select().from(withdrawals).where(and(eq(withdrawals.userId, userId), eq(withdrawals.clientRequestId, input.clientRequestId)));
    if (existing[0]) return this.withdrawalView(existing[0]);
    await this.fraud.assertNotFrozen(userId);
    if (await this.fraud.checkWithdrawal(userId, number.e164, amountCents)) throw frozenError();
    // 100% deposit bonus rules: withdrawing before wagering is complete cancels the remaining bonus and its winnings.
    const open = await this.bonus.wageringSummary(userId);
    if (open.length && !input.cancelBonus) {
      const bonusCents = open.reduce((a, g) => a + g.bonusCents, 0);
      const winningsCents = open.reduce((a, g) => a + g.winningsCents, 0);
      const leftCents = open.reduce((a, g) => a + Math.max(0, g.requiredCents - g.wageredCents), 0);
      throw new ConflictException({
        message: `Your bonus wagering is not complete (${formatUsd(leftCents)} left to bet). Withdrawing now cancels your ${[bonusCents ? `${formatUsd(bonusCents)} bonus` : '', winningsCents ? `${formatUsd(winningsCents)} bonus winnings` : ''].filter(Boolean).join(' and ') || 'bonus'}.`,
        reason: 'active_bonus',
        bonusCents,
        winningsCents,
        wageringLeftCents: leftCents,
      });
    }
    const [pending] = await this.db.select({ n: count() }).from(withdrawals).where(and(eq(withdrawals.userId, userId), eq(withdrawals.status, 'pending')));
    if (Number(pending!.n) >= MAX_PENDING_WITHDRAWALS) throw new ConflictException({ message: 'You already have withdrawals waiting for approval.', reason: 'too_many_pending' });

    const w = await this.db.transaction(async (tx) => {
      // One withdrawal at a time per player, so the conditions below can't be raced.
      await tx.execute(sql`select pg_advisory_xact_lock(${7_310_000_000 + userId})`);
      const terms = await this.withdrawalTerms(userId, tx);
      const feeCents = Math.round((amountCents * terms.feeBp) / 10_000);
      if (amountCents > terms.availableCents && terms.lockedCents > 0)
        throw new BadRequestException({
          message: `${formatUsd(terms.lockedCents)} of your balance comes from EcoCash deposits we are still checking (and what you won with them). It can be withdrawn once they are confirmed. You can withdraw up to ${formatUsd(terms.availableCents)} now.`,
          reason: 'insufficient_funds',
        });
      if (amountCents > terms.availableCents && terms.winningsCents > 0)
        throw new BadRequestException({
          message: `${formatUsd(terms.winningsCents)} of your balance was won with free bets and is taken back when you withdraw. You can withdraw up to ${formatUsd(terms.availableCents)}.`,
          reason: 'insufficient_funds',
        });
      if ((feeCents > 0 || terms.freeBetIds.length > 0 || terms.winningsCents > 0) && !input.acceptTerms) {
        const parts: string[] = [];
        if (feeCents > 0)
          parts.push(`You received free bets and have bet ${formatUsd(terms.stakedCents)} of the ${formatUsd(terms.neededCents)} needed (${terms.turnoverBp / 100}% of your deposits), so this withdrawal has a ${terms.feeBp / 100}% fee of ${formatUsd(feeCents)}: you will receive ${formatUsd(amountCents - feeCents)}.`);
        if (terms.freeBetIds.length) parts.push(`Your ${terms.freeBetIds.length} unused free bet${terms.freeBetIds.length === 1 ? '' : 's'} (${formatUsd(terms.freeBetsCents)}) will be cancelled.`);
        if (terms.winningsCents > 0) parts.push(`${formatUsd(terms.winningsCents)} won with free bets will be taken back.`);
        throw new ConflictException({
          message: parts.join(' '),
          reason: 'withdrawal_terms',
          feeCents,
          receiveCents: amountCents - feeCents,
          leftToBetCents: terms.leftToBetCents,
          freeBets: terms.freeBetIds.length,
          freeBetsCents: terms.freeBetsCents,
          forfeitCents: terms.winningsCents,
        });
      }
      const account = await this.wallet.playerAccountId(userId, tx);
      const [row] = await tx
        .insert(withdrawals)
        .values({ userId, fullName: input.fullName.replace(/\s+/g, ' ').trim(), ecocashNumber: number.e164, amountCents: amountCents - feeCents, feeCents, forfeitedCents: terms.winningsCents, clientRequestId: input.clientRequestId })
        .returning();
      if (terms.freeBetIds.length) await tx.update(freeBets).set({ status: 'cancelled' }).where(and(inArray(freeBets.id, terms.freeBetIds), eq(freeBets.status, 'available')));
      for (const fw of terms.winnings)
        await this.mustPost(tx, {
          kind: 'correction',
          reference: `fbforfeit:ticket:${fw.ticketId}:w${row!.id}`,
          description: `Free bet winnings taken back (withdrawal #${row!.id})`,
          legs: [
            { accountId: account, amountCents: -fw.cents },
            { accountId: await this.wallet.systemAccountId('promotions', tx), amountCents: fw.cents },
          ],
        });
      // Throws InsufficientFunds (and rolls everything back) if the balance is too low.
      await this.mustPost(tx, {
        kind: 'withdrawal',
        reference: withdrawalRef('hold', row!),
        description: `Withdrawal to EcoCash ${number.local} (waiting for approval)${feeCents ? `, fee ${formatUsd(feeCents)}` : ''}`,
        legs: [
          { accountId: account, amountCents: -amountCents },
          { accountId: await this.wallet.systemAccountId('withdrawals_pending', tx), amountCents: amountCents - feeCents },
          ...(feeCents ? [{ accountId: await this.wallet.systemAccountId('house', tx), amountCents: feeCents }] : []),
        ],
      });
      if (input.cancelBonus) await this.bonus.cancelWagering(tx, userId);
      return row!;
    }).catch((err) => {
      if (err instanceof BadRequestException) throw err;
      if (err?.response?.reason === 'insufficient_funds') throw new BadRequestException({ message: 'Your balance is too low for this withdrawal.', reason: 'insufficient_funds' });
      throw err;
    });
    this.logger.log(`Withdrawal #${w.id} requested: ${amountCents}c`);
    return this.withdrawalView(w);
  }

  async myWithdrawals(userId: number) {
    const rows = await this.db.select().from(withdrawals).where(eq(withdrawals.userId, userId)).orderBy(desc(withdrawals.id)).limit(20);
    return rows.map((r) => this.withdrawalView(r));
  }

  /**
   * Staff decision. Approve once the money was sent to the player's EcoCash (the held amount is
   * paid out); reject to give the held amount back to the player's balance.
   */
  async decideWithdrawal(id: number, adminId: number, decision: 'approve' | 'reject', note: string | null) {
    const result = await this.db.transaction(async (tx) => {
      const [w] = await tx.select().from(withdrawals).where(eq(withdrawals.id, id)).for('update');
      if (!w) throw new NotFoundException('Withdrawal not found');
      if (w.status !== 'pending') throw new ConflictException({ message: `This withdrawal was already ${w.status === 'paid' ? 'approved' : 'rejected'}`, reason: 'already_decided' });
      const held = await this.wallet.systemAccountId('withdrawals_pending', tx);
      if (decision === 'approve') {
        await this.mustPost(tx, {
          kind: 'adjustment',
          reference: withdrawalRef('paid', w),
          description: `Withdrawal #${w.id} sent to EcoCash`,
          adminId,
          legs: [
            { accountId: held, amountCents: -w.amountCents },
            { accountId: await this.wallet.systemAccountId('cash_out', tx), amountCents: w.amountCents },
          ],
        });
      } else {
        await this.mustPost(tx, {
          kind: 'withdrawal',
          reference: withdrawalRef('rejected', w),
          description: `Withdrawal #${w.id} not approved: money returned`,
          adminId,
          legs: [
            { accountId: held, amountCents: -w.amountCents },
            // The fee is given back too.
            ...(w.feeCents ? [{ accountId: await this.wallet.systemAccountId('house', tx), amountCents: -w.feeCents }] : []),
            { accountId: await this.wallet.playerAccountId(w.userId, tx), amountCents: w.amountCents + w.feeCents },
          ],
        });
      }
      const [saved] = await tx
        .update(withdrawals)
        .set({ status: decision === 'approve' ? 'paid' : 'rejected', adminId, adminNote: note, decidedAt: new Date(), updatedAt: new Date() })
        .where(eq(withdrawals.id, w.id))
        .returning();
      return saved!;
    });
    if (decision === 'approve')
      await this.notifications.notifyUser(result.userId, 'withdrawal', 'Withdrawal sent', `${formatUsd(result.amountCents)} has been sent to your EcoCash.`, '/deposit?tab=withdraw');
    else
      await this.notifications.notifyUser(result.userId, 'withdrawal', 'Withdrawal not approved', `${formatUsd(result.amountCents)} is back in your balance.${note ? ` Reason: ${note}` : ''}`, '/deposit?tab=withdraw');
    return result;
  }

  /* ---------------- staff lists ---------------- */

  async adminWithdrawals(status: (typeof withdrawals.$inferSelect)['status'] | null, page: number, pageSize: number) {
    const where = status ? eq(withdrawals.status, status) : undefined;
    const [rows, [total], [waiting]] = await Promise.all([
      this.db
        .select({ w: withdrawals, playerName: users.fullName, playerPhone: users.phone })
        .from(withdrawals)
        .innerJoin(users, eq(users.id, withdrawals.userId))
        .where(where)
        .orderBy(status === 'pending' ? withdrawals.id : desc(withdrawals.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(withdrawals).where(where),
      this.db.select({ n: count(), sum: sql<number>`coalesce(sum(${withdrawals.amountCents}), 0)::bigint` }).from(withdrawals).where(eq(withdrawals.status, 'pending')),
    ]);
    return {
      data: rows.map((r) => ({ ...this.withdrawalView(r.w), userId: r.w.userId, playerName: r.playerName, playerPhone: r.playerPhone, adminNote: r.w.adminNote })),
      total: Number(total!.n),
      pending: { count: Number(waiting!.n), amountCents: Number(waiting!.sum) },
      page,
      pageSize,
    };
  }
}

import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { and, count, desc, eq, freeBets, gt, inArray, lt, or, isNull, payments, sql, users, withdrawals, type DbHandle } from '@betpro/db';
import { formatUsd, formatZig, mobileMoneyNumber, PAYMENT_METHOD_INFO, usdToZigCents, weekdayIn, withdrawalDaysText, zigToUsdCents, type PaymentMethod } from '@betpro/shared';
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
import { DISCHUB_METHODS, DischubClient, DischubError, type StatusResult } from './dischub.client';

export const DISCHUB_FETCH = Symbol('DISCHUB_FETCH');
/** A pending deposit is checked with Dischub at most this often when the player's page asks. */
const CHECK_EVERY_MS = 5_000;
/**
 * Unpaid deposits are closed ("expired") after this long: 60 s for an EcoCash PIN prompt, longer
 * for InnBucks (scan or type a code) and card (type the card details). The player's page closes
 * them on time; the worker (every 15 s) closes them when nobody is watching.
 */
const ECOCASH_EXPIRE_MS = 60_000;
const OTHER_EXPIRE_MS = 10 * 60_000;
const expireAfterMs = (method: PaymentRow['method']) => (method === 'ecocash' ? ECOCASH_EXPIRE_MS : OTHER_EXPIRE_MS);
const CLOSED_NOTE = 'If you already entered your PIN, the money will still be added.';
/**
 * A closed deposit is still checked with Dischub this long (every LATE_CHECK_EVERY_MS), so a player
 * who types the PIN late is still credited and never loses money.
 */
const LATE_CHECK_FOR_MS = 2 * 3_600_000;
const LATE_CHECK_EVERY_MS = 120_000;

/** Withdrawing this soon after a bonus or free bet also takes back bonus-ticket winnings. */
const BONUS_WINDOW_MS = 10 * 3600_000;
const MAX_PENDING_WITHDRAWALS = 3;

type WithdrawalRow = typeof withdrawals.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;

/**
 * Ledger references (unique, so a movement is never applied twice). They include the record's
 * creation time as well as its id, so ids reused after a database restore can't collide.
 */
const depositRef = (p: Pick<PaymentRow, 'id' | 'createdAt'>) => `deposit:dischub:${p.id}-${p.createdAt.getTime()}`;
const withdrawalRef = (step: 'hold' | 'paid' | 'rejected' | 'returned', w: Pick<WithdrawalRow, 'id' | 'createdAt'>) => `withdrawal:${step}:${w.id}-${w.createdAt.getTime()}`;

/**
 * Deposits through Dischub (EcoCash, InnBucks, card) and EcoCash withdrawal requests.
 *
 * A deposit is credited ONLY when BetProStar's server asks Dischub for the order's status and gets
 * "success" for the same order id, the same amount in USD and our merchant account. Nothing the
 * player's browser sends can credit money. Crediting happens once: the payment row is locked and
 * the ledger reference is unique.
 *
 * Withdrawals: the amount is held at once and staff send it, then approve.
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
    @Inject(DISCHUB_FETCH) private readonly fetchFn: typeof fetch,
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

  /** The Dischub client, or null until the owner has entered the API key and merchant email. */
  client(): DischubClient | null {
    const apiKey = this.secrets.get('DISCHUB_API_KEY');
    const recipient = this.secrets.get('DISCHUB_MERCHANT_EMAIL');
    if (!apiKey || !recipient) return null;
    const baseUrl = this.config.NODE_ENV === 'test' ? this.config.DISCHUB_BASE_URL : undefined;
    return new DischubClient({ apiKey, recipient, recipientName: this.secrets.get('DISCHUB_MERCHANT_NAME') || 'BetProStar', baseUrl }, this.fetchFn);
  }

  /** Which deposit methods players can use right now, and the limits. */
  options() {
    const s = this.settings.betting;
    const ready = this.client() !== null;
    const enabled: Partial<Record<PaymentMethod, boolean>> = { ecocash: s.depositEcocash, innbucks: s.depositInnbucks, card: s.depositCard };
    const methods = (Object.keys(enabled) as PaymentMethod[]).filter((m) => ready && enabled[m] && DISCHUB_METHODS[m]);
    return {
      depositsAvailable: methods.length > 0,
      methods,
      minDepositCents: s.minDepositCents,
      maxDepositCents: s.maxDepositCents,
      withdrawalsEnabled: s.withdrawalsEnabled,
      withdrawalDays: s.withdrawalDays,
      withdrawalDaysText: withdrawalDaysText(s.withdrawalDays),
      withdrawalOpenToday: s.withdrawalDays.includes(weekdayIn(this.config.REPORTS_TIMEZONE)),
      minWithdrawalCents: s.minWithdrawalCents,
      maxWithdrawalCents: s.maxWithdrawalCents,
      // ZiG deposits: paid in ZiG, added to the balance in US dollars at this rate.
      zig: {
        enabled: s.zigDepositsEnabled && methods.length > 0,
        zigPerUsd: s.zigPerUsdMilli / 1000,
        minDepositCents: usdToZigCents(s.minDepositCents, s.zigPerUsdMilli),
        maxDepositCents: Math.floor((s.maxDepositCents * s.zigPerUsdMilli) / 1000),
      },
    };
  }

  private view(p: PaymentRow) {
    const open = p.status === 'pending';
    return {
      id: p.id,
      method: p.method,
      amountCents: p.amountCents,
      currency: p.currency === 'ZWG' ? ('ZWG' as const) : ('USD' as const),
      /** What Dischub charges: ZiG for ZiG deposits, else the same as amountCents. */
      chargedCents: p.chargedCents ?? p.amountCents,
      zigPerUsd: p.zigPerUsdMilli ? p.zigPerUsdMilli / 1000 : null,
      phone: p.phone,
      status: p.status,
      reference: p.reference,
      redirectUrl: open ? p.redirectUrl : null,
      authCode: open ? p.authCode : null,
      qrCode: open ? p.qrCode : null,
      // Problems with our settings are for staff only (they see the full text in admin → Deposits).
      error: p.error?.startsWith('Dischub refused') ? 'Online deposits are not available right now. Please try again later.' : p.error,
      createdAt: p.createdAt.toISOString(),
      paidAt: p.paidAt?.toISOString() ?? null,
    };
  }

  /* ---------------- deposits ---------------- */

  async startDeposit(userId: number, input: { method: PaymentMethod; amountUsd: number; phone?: string; currency?: 'USD' | 'ZWG' }) {
    const client = this.client();
    if (!client) throw new ServiceUnavailableException({ message: 'Online deposits are not available right now', reason: 'payments_not_ready' });
    const opts = this.options();
    if (!opts.methods.includes(input.method)) throw new BadRequestException({ message: `${PAYMENT_METHOD_INFO[input.method].name} is not available right now`, reason: 'method_unavailable' });
    const zig = input.currency === 'ZWG';
    if (zig && !opts.zig.enabled) throw new BadRequestException({ message: 'ZiG deposits are not available right now', reason: 'zig_disabled' });
    // For ZiG the player types ZiG; the rate is fixed now, so they get exactly what the screen showed.
    const rate = this.settings.betting.zigPerUsdMilli;
    const chargedCents = Math.round(input.amountUsd * 100);
    const amountCents = zig ? zigToUsdCents(chargedCents, rate) : chargedCents;
    const show = (usd: number, z: number) => (zig ? formatZig(z) : formatUsd(usd));
    if (amountCents < opts.minDepositCents) throw new BadRequestException({ message: `The minimum deposit is ${show(opts.minDepositCents, opts.zig.minDepositCents)}`, reason: 'amount_too_low' });
    if (amountCents > opts.maxDepositCents) throw new BadRequestException({ message: `The maximum deposit is ${show(opts.maxDepositCents, opts.zig.maxDepositCents)}`, reason: 'amount_too_high' });
    const [u] = await this.db.select({ status: users.status, phone: users.phone }).from(users).where(eq(users.id, userId));
    if (u?.status !== 'active') throw new BadRequestException({ message: 'Your account must be verified before you can deposit', reason: 'not_active' });
    // EcoCash: the prompt goes to the number the player types. Other methods: the account's phone identifies the payer.
    const phone = input.method === 'ecocash' ? (input.phone ? mobileMoneyNumber(input.phone, 'ecocash') : null) : mobileMoneyNumber(input.phone || u.phone || '', 'innbucks');
    if (!phone) throw new BadRequestException({ message: input.method === 'ecocash' ? 'Enter a valid EcoCash number, e.g. 0771 234 567' : 'Enter a valid phone number, e.g. 0771 234 567', reason: 'bad_phone' });

    const [row] = await this.db
      .insert(payments)
      .values({ userId, method: input.method, amountCents, ...(zig ? { currency: 'ZWG', chargedCents, zigPerUsdMilli: rate } : {}), phone: phone.e164, reference: `tmp-${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` })
      .returning();
    // Dischub order ids are at most 30 characters; the creation time keeps them unique after a database restore.
    const reference = `BPSD${row!.id}T${row!.createdAt.getTime().toString(36)}`.slice(0, 30);
    try {
      const r = await client.create({ orderId: reference, amountCents: zig ? chargedCents : amountCents, method: input.method, phone: phone.local, currency: zig ? 'ZWG' : 'USD' });
      const [saved] = await this.db
        .update(payments)
        .set({ reference, redirectUrl: r.redirectUrl, authCode: r.code, qrCode: r.qrCode, providerStatus: r.providerStatus ?? 'Sent', updatedAt: new Date() })
        .where(eq(payments.id, row!.id))
        .returning();
      return this.view(saved!);
    } catch (err) {
      const detail = err instanceof DischubError ? err.message : 'The payment service could not be reached. Please try again.';
      const configProblem = err instanceof DischubError && err.config;
      const message = configProblem ? 'Online deposits are not available right now. Please try again later or contact support.' : detail;
      await this.db.update(payments).set({ reference, status: 'failed', error: detail.slice(0, 600), updatedAt: new Date() }).where(eq(payments.id, row!.id));
      this.logger.warn(`Deposit ${reference} could not start: ${err instanceof Error ? err.message : err}`);
      throw new BadRequestException({ message, reason: configProblem ? 'payments_misconfigured' : 'payment_error' });
    }
  }

  /** A player's deposit; while pending, Dischub is asked for news (at most every few seconds). */
  async deposit(userId: number, id: number) {
    const [p] = await this.db.select().from(payments).where(and(eq(payments.id, id), eq(payments.userId, userId)));
    if (!p) throw new NotFoundException('Deposit not found');
    if (p.status === 'pending' && (!p.lastCheckedAt || Date.now() - p.lastCheckedAt.getTime() > CHECK_EVERY_MS)) {
      await this.check(p.id);
      await this.expireIfDue(p.id);
      const [again] = await this.db.select().from(payments).where(eq(payments.id, id));
      return this.view(again!);
    }
    if (p.status === 'pending' && (await this.expireIfDue(p.id))) {
      const [again] = await this.db.select().from(payments).where(eq(payments.id, id));
      return this.view(again!);
    }
    return this.view(p);
  }

  /** Closes a still-unpaid deposit once its time is up (60 s for EcoCash). True when it was closed. */
  private async expireIfDue(id: number): Promise<boolean> {
    const [p] = await this.db.select({ method: payments.method, createdAt: payments.createdAt, status: payments.status }).from(payments).where(eq(payments.id, id));
    if (!p || p.status !== 'pending' || Date.now() - p.createdAt.getTime() < expireAfterMs(p.method)) return false;
    const done = await this.db
      .update(payments)
      .set({ status: 'expired', error: `Not paid within ${p.method === 'ecocash' ? '60 seconds' : '10 minutes'}, so it was closed. ${CLOSED_NOTE}`, updatedAt: new Date() })
      .where(and(eq(payments.id, id), eq(payments.status, 'pending')))
      .returning({ id: payments.id });
    return done.length > 0;
  }

  /** The player cancels a deposit (e.g. no PIN prompt arrived). A late payment is still credited. */
  async cancelDeposit(userId: number, id: number) {
    const [p] = await this.db.select().from(payments).where(and(eq(payments.id, id), eq(payments.userId, userId)));
    if (!p) throw new NotFoundException('Deposit not found');
    if (p.status === 'pending') {
      await this.check(p.id); // paid in the meantime? Then it is credited, not cancelled.
      await this.db
        .update(payments)
        .set({ status: 'cancelled', error: `You cancelled this deposit. ${CLOSED_NOTE}`, updatedAt: new Date() })
        .where(and(eq(payments.id, id), eq(payments.status, 'pending')));
    }
    const [again] = await this.db.select().from(payments).where(eq(payments.id, id));
    return this.view(again!);
  }

  async myDeposits(userId: number) {
    const rows = await this.db.select().from(payments).where(eq(payments.userId, userId)).orderBy(desc(payments.id)).limit(20);
    return rows.map((r) => this.view(r));
  }

  /** Asks Dischub for the payment's status and records it; credits the player when it is paid. */
  async check(paymentId: number): Promise<PaymentRow['status'] | null> {
    const client = this.client();
    const [p] = await this.db.select().from(payments).where(eq(payments.id, paymentId));
    // Only Dischub orders (BPSD…T…) are checked here; old Paynow payments are history.
    const open = p?.status === 'pending' || p?.status === 'expired' || p?.status === 'cancelled';
    if (!client || !p || !open || !/^BPSD\d+T/.test(p.reference)) return p?.status ?? null;
    await this.db.update(payments).set({ lastCheckedAt: new Date() }).where(eq(payments.id, p.id));
    let s: StatusResult;
    try {
      s = await client.status(p.reference);
    } catch (err) {
      this.logger.warn(`Could not check ${p.reference}: ${err instanceof Error ? err.message : err}`);
      if (err instanceof DischubError && err.config) await this.db.update(payments).set({ error: err.message.slice(0, 600) }).where(eq(payments.id, p.id));
      return 'pending';
    }
    if (s.orderId && s.orderId !== p.reference) {
      this.logger.error(`Dischub status for ${p.reference} names another order (${s.orderId}); not credited`);
      return 'pending';
    }
    if (s.status === 'success') {
      // Dischub's "recipient" in the answer is the business name, so the order id, amount and currency are what is checked.
      const charged = p.chargedCents ?? p.amountCents;
      const problem =
        s.amountCents !== charged
          ? `Dischub reports ${s.amountCents === null ? 'no amount' : p.currency === 'ZWG' ? formatZig(s.amountCents) : formatUsd(s.amountCents)} paid`
          : s.currency && s.currency.toUpperCase() !== p.currency
            ? `Dischub reports the payment in ${s.currency}`
            : null;
      if (problem) {
        // Never credit something different from what the player asked for: staff must look at it.
        await this.db.update(payments).set({ providerStatus: 'success', error: `${problem}; check before crediting`.slice(0, 600), updatedAt: new Date() }).where(eq(payments.id, p.id));
        this.logger.error(`Deposit ${p.reference} not credited: ${problem}`);
        return 'pending';
      }
      await this.credit(p.id);
      return 'paid';
    }
    if (s.status === 'failed') {
      await this.db
        .update(payments)
        .set({ status: 'failed', providerStatus: 'failed', error: s.reason ? `Not paid: ${s.reason}`.slice(0, 600) : null, updatedAt: new Date() })
        .where(and(eq(payments.id, p.id), inArray(payments.status, ['pending', 'expired', 'cancelled'])));
      return 'failed';
    }
    await this.db.update(payments).set({ providerStatus: (s.reason ?? s.status).slice(0, 40), updatedAt: new Date() }).where(eq(payments.id, p.id));
    return p.status;
  }

  /**
   * Staff approve a deposit by hand when the money reached the business but Dischub showed an error
   * (or it timed out). Credits it exactly like a paid deposit; never twice.
   */
  async approveManually(paymentId: number) {
    const [p] = await this.db.select({ status: payments.status }).from(payments).where(eq(payments.id, paymentId)).limit(1);
    if (!p) throw new NotFoundException('Deposit not found');
    if (p.status === 'paid') throw new BadRequestException({ message: 'This deposit is already paid', reason: 'already_paid' });
    const credited = await this.credit(paymentId, true);
    if (!credited) throw new BadRequestException({ message: 'This deposit could not be approved', reason: 'not_approved' });
    return { ok: true };
  }

  private async credit(paymentId: number, byStaff = false): Promise<boolean> {
    const done = await this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
      // A deposit closed for taking too long is still credited if Dischub later reports it paid.
      // Staff may also approve one that failed (money taken although Dischub showed an error).
      if (!p || (p.status !== 'pending' && p.status !== 'expired' && p.status !== 'cancelled' && !(byStaff && p.status === 'failed'))) return null;
      const firstDeposit = (await this.wallet.depositCount(p.userId, tx)) === 0;
      const posted = await this.wallet.post(tx, {
        kind: 'deposit',
        reference: depositRef(p),
        description:
          p.currency === 'ZWG' && p.chargedCents && p.zigPerUsdMilli
            ? `${PAYMENT_METHOD_INFO[p.method].name} deposit via Dischub: ${formatZig(p.chargedCents)} at ZiG ${p.zigPerUsdMilli / 1000} per $1 (${p.reference})`
            : `${PAYMENT_METHOD_INFO[p.method].name} deposit via Dischub (${p.reference})`,
        legs: [
          // The "paynow" system account is the online payments account (Paynow before, Dischub now).
          { accountId: await this.wallet.systemAccountId('paynow', tx), amountCents: -p.amountCents },
          { accountId: await this.wallet.playerAccountId(p.userId, tx), amountCents: p.amountCents },
        ],
      });
      await tx.update(payments).set({ status: 'paid', paidAt: new Date(), providerStatus: byStaff ? 'approved by staff' : 'success', error: null, updatedAt: new Date() }).where(eq(payments.id, p.id));
      return posted.duplicate ? null : { p, firstDeposit };
    });
    if (!done) return false;
    const { p, firstDeposit } = done;
    this.logger.log(`Deposit ${p.reference} paid: ${p.amountCents}c`);
    const ref = depositRef(p);
    await this.commission.onDeposit({ customerId: p.userId, depositId: ref, amountCents: p.amountCents, isFirstDeposit: firstDeposit }).catch((e) => this.logger.error(`Commission on ${ref}: ${e}`));
    await this.promotions.onDeposit({ userId: p.userId, depositRef: ref, amountCents: p.amountCents, isFirstDeposit: firstDeposit }).catch((e) => this.logger.error(`Promotions on ${ref}: ${e}`));
    await this.notifications.notifyUser(p.userId, 'deposit', 'Deposit received', p.currency === 'ZWG' && p.chargedCents ? `Your ${formatZig(p.chargedCents)} deposit was changed to ${formatUsd(p.amountCents)} and added to your balance.` : `${formatUsd(p.amountCents)} has been added to your balance.`, '/wallet');
    return true;
  }

  /**
   * Worker job (every 15 s): check deposits with Dischub, then close the ones still unpaid (60 s
   * for EcoCash). Closed or cancelled deposits are checked again every 2 minutes for 2 hours, so a
   * late payment is still credited.
   */
  async checkPending(): Promise<{ checked: number; paid: number; expired: number }> {
    const now = Date.now();
    const due = await this.db
      .select({ id: payments.id })
      .from(payments)
      .where(
        or(
          and(eq(payments.status, 'pending'), or(isNull(payments.lastCheckedAt), lt(payments.lastCheckedAt, new Date(now - 12_000)))),
          and(
            inArray(payments.status, ['expired', 'cancelled']),
            gt(payments.createdAt, new Date(now - LATE_CHECK_FOR_MS)),
            or(isNull(payments.lastCheckedAt), lt(payments.lastCheckedAt, new Date(now - LATE_CHECK_EVERY_MS))),
          ),
        ),
      )
      .orderBy(payments.id)
      .limit(200);
    let paid = 0;
    for (const d of due) if ((await this.check(d.id)) === 'paid') paid++;
    const old = await this.db
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.status, 'pending'), or(and(eq(payments.method, 'ecocash'), lt(payments.createdAt, new Date(Date.now() - ECOCASH_EXPIRE_MS))), lt(payments.createdAt, new Date(Date.now() - OTHER_EXPIRE_MS)))));
    let expired = 0;
    for (const o of old) if (await this.expireIfDue(o.id)) expired++;
    return { checked: due.length, paid, expired };
  }

  /** Admin "Test connection": asks Dischub about an order that doesn't exist, to see whether the key is accepted. */
  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const client = this.client();
    if (!client) return { ok: false, message: 'Enter the Dischub API key and merchant email first.' };
    try {
      await client.status(`BPSTEST${Date.now().toString(36)}`);
      return { ok: true, message: 'Dischub accepted the API key.' };
    } catch (err) {
      if (err instanceof DischubError && err.config) return { ok: false, message: err.message };
      if (err instanceof DischubError && /missing or invalid required keys/i.test(err.message))
        return { ok: false, message: `Dischub did not accept the request (${err.message}). Check that the merchant email is exactly the email of your Dischub account.` };
      // The test asks about an order that doesn't exist: "no order found" means the key and the email were both accepted.
      if (err instanceof DischubError && /no order found/i.test(err.message)) return { ok: true, message: 'Connected: Dischub accepted the API key and the merchant email. Deposits are ready.' };
      // Dischub answers an unknown order with an error, but that still means the key was accepted.
      if (err instanceof DischubError && !/could not be reached/.test(err.message)) return { ok: true, message: `Dischub answered (the key was not refused): ${err.message}` };
      return { ok: false, message: err instanceof Error ? err.message : 'Dischub could not be reached' };
    }
  }

  /** Admin list of deposits. */
  async adminDeposits(status: PaymentRow['status'] | null, page: number, pageSize: number) {
    const where = status ? eq(payments.status, status) : undefined;
    const [rows, [total]] = await Promise.all([
      this.db
        .select({ p: payments, phone: users.phone, name: users.fullName })
        .from(payments)
        .innerJoin(users, eq(users.id, payments.userId))
        .where(where)
        .orderBy(desc(payments.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(payments).where(where),
    ]);
    return {
      data: rows.map((r) => ({ ...this.view(r.p), qrCode: null, error: r.p.error, userId: r.p.userId, playerPhone: r.phone, playerName: r.name, providerStatus: r.p.providerStatus, provider: /^BPSD\d+T/.test(r.p.reference) ? 'Dischub' : 'Paynow' })),
      total: Number(total!.n),
      page,
      pageSize,
    };
  }

  /* ---------------- withdrawals ---------------- */

  private withdrawalView(w: typeof withdrawals.$inferSelect) {
    return {
      id: w.id,
      fullName: w.fullName,
      ecocashNumber: w.ecocashNumber,
      amountCents: w.amountCents,
      /** What was actually sent (less than asked when staff rounded down; the rest went back). */
      sentCents: w.status === 'paid' ? (w.sentCents ?? w.amountCents) : null,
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
    // No withdrawal fee is ever charged, so there is no amount to bet first.
    const neededCents = 0;

    // Withdrawing within 10 hours of the latest bonus or free bet takes back bonus-ticket winnings too.
    const [recent] = await db.execute<{ at: string | null }>(sql`
      select greatest(
        (select max(created_at) from bonus_grants where user_id = ${userId} and parent_grant_id is null),
        (select max(created_at) from free_bets where user_id = ${userId})
      ) as at`);
    const recentBonus = recent?.at ? Date.now() - new Date(recent.at).getTime() < BONUS_WINDOW_MS : false;

    let freeBetIds: number[] = [];
    let freeBetsCents = 0;
    let winnings: { ticketId: number; cents: number }[] = [];
    // Always: a withdrawal cancels unused free bets, the bonus balance and open free-bet/bonus tickets,
    // and takes back what free-bet tickets won since the last withdrawal (and bonus tickets too, within
    // 10 hours of the latest bonus or free bet).
    {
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
        where t.user_id = ${userId} and (t.free_bet_id is not null or (${recentBonus} and t.bonus_stake))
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
    // All bonus money still in the bonus account (including unfinished deposit-bonus wagering).
    const bonusCents = Math.max(0, await this.wallet.bonusBalanceCents(userId));
    const [ot] = await db.execute<{ n: string }>(sql`select count(*) as n from tickets where user_id = ${userId} and status = 'open' and (free_bet_id is not null or bonus_stake)`);
    const openBonusTickets = Number(ot?.n ?? 0);
    // EcoCash deposits still being checked (and what was won with them) cannot be withdrawn yet.
    const [lk] = await db.execute<{ s: string }>(sql`select coalesce(sum(locked_cents), 0) as s from manual_deposits where user_id = ${userId} and status = 'pending'`);
    const lockedCents = Number(lk?.s ?? 0);
    return {
      lockedCents,
      depositsCents,
      stakedCents,
      neededCents,
      leftToBetCents: Math.max(0, neededCents - stakedCents),
      feeBp: 0,
      turnoverBp: s.withdrawalTurnoverBp,
      freeBetIds,
      freeBetsCents,
      winnings,
      winningsCents,
      bonusCents,
      openBonusTickets,
      recentBonus,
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
      bonusCents: t.bonusCents,
      lockedCents: t.lockedCents,
      availableCents: t.availableCents,
    };
  }

  /** A player asks to be paid to EcoCash. The amount leaves their balance now (held) until staff decide. */
  async requestWithdrawal(userId: number, input: { fullName: string; ecocash: string; amountUsd: number; clientRequestId: string; cancelBonus?: boolean; acceptTerms?: boolean }) {
    const s = this.settings.betting;
    if (!s.withdrawalsEnabled) throw new ServiceUnavailableException({ message: 'Withdrawals are paused right now. Please try again later.', reason: 'withdrawals_disabled' });
    if (!s.withdrawalDays.includes(weekdayIn(this.config.REPORTS_TIMEZONE)))
      throw new BadRequestException({ message: `Withdrawals can be requested on ${withdrawalDaysText(s.withdrawalDays)} only. Please come back then.`, reason: 'withdrawal_day' });
    const amountCents = Math.round(input.amountUsd * 100);
    if (amountCents < s.minWithdrawalCents) throw new BadRequestException({ message: `The minimum withdrawal is ${formatUsd(s.minWithdrawalCents)}`, reason: 'amount_too_low' });
    if (amountCents > s.maxWithdrawalCents) throw new BadRequestException({ message: `The maximum withdrawal is ${formatUsd(s.maxWithdrawalCents)}`, reason: 'amount_too_high' });
    const number = mobileMoneyNumber(input.ecocash, 'ecocash');
    if (!number) throw new BadRequestException({ message: 'Enter a valid EcoCash number (077…, 078… or 079…)', reason: 'bad_phone' });
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, userId));
    if (u?.status !== 'active') throw new BadRequestException({ message: 'Your account must be verified before you can withdraw', reason: 'not_active' });

    const existing = await this.db.select().from(withdrawals).where(and(eq(withdrawals.userId, userId), eq(withdrawals.clientRequestId, input.clientRequestId)));
    if (existing[0]) return this.withdrawalView(existing[0]);
    await this.fraud.assertNotFrozen(userId);
    if (await this.fraud.checkWithdrawal(userId, number.e164, amountCents)) throw frozenError();
    // Bonuses are cancelled automatically with the withdrawal (below), in the same step.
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
      if (feeCents > 0 && !input.acceptTerms) {
        const parts: string[] = [];
        if (feeCents > 0)
          parts.push(`You received free bets and have bet ${formatUsd(terms.stakedCents)} of the ${formatUsd(terms.neededCents)} needed (${terms.turnoverBp / 100}% of your deposits), so this withdrawal has a ${terms.feeBp / 100}% fee of ${formatUsd(feeCents)}: you will receive ${formatUsd(amountCents - feeCents)}.`);
        if (terms.freeBetIds.length) parts.push(`Your ${terms.freeBetIds.length} unused free bet${terms.freeBetIds.length === 1 ? '' : 's'} (${formatUsd(terms.freeBetsCents)}) will be cancelled.`);
        if (terms.bonusCents > 0) parts.push(`Your bonus balance of ${formatUsd(terms.bonusCents)} will be cancelled.`);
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
          bonusCents: terms.bonusCents,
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
      // Always: unfinished deposit-bonus wagering is closed and every cent of bonus money taken back.
      const wag = await this.bonus.cancelWagering(tx, userId);
      const bonusLeft = await this.bonus.spendableCents(tx, userId);
      const bonusTaken = wag.bonusCents + wag.winningsCents + (bonusLeft > 0 ? await this.bonus.takeBack(tx, { userId, amountCents: bonusLeft, reference: `wbonus:w${row!.id}`, reason: `withdrawal #${row!.id} requested` }) : 0);
      // Open tickets paid with a free bet or bonus money are cancelled: they can no longer win.
      const voided = await tx.execute<{ id: number; free_bet_id: number | null }>(sql`
        update tickets set status = 'void', payout_cents = 0, settled_at = now(), void_reason = ${`Cancelled: withdrawal #${row!.id} requested`}
        where user_id = ${userId} and status = 'open' and (free_bet_id is not null or bonus_stake)
        returning id, free_bet_id`);
      // Their free bets are marked cancelled too (not "used").
      const fbIds = voided.map((v) => Number((v as { free_bet_id: number | null }).free_bet_id)).filter((x) => x > 0);
      if (fbIds.length) await tx.update(freeBets).set({ status: 'cancelled' }).where(inArray(freeBets.id, fbIds));
      return Object.assign(row!, { _forfeit: { freeBets: terms.freeBetIds.length, freeBetsCents: terms.freeBetsCents, winningsCents: terms.winningsCents, bonusCents: bonusTaken, tickets: voided.length } });
    }).catch((err) => {
      if (err instanceof BadRequestException) throw err;
      if (err?.response?.reason === 'insufficient_funds') throw new BadRequestException({ message: 'Your balance is too low for this withdrawal.', reason: 'insufficient_funds' });
      throw err;
    });
    this.logger.log(`Withdrawal #${w.id} requested: ${amountCents}c`);
    // Tell the player what the withdrawal cancelled (it happens automatically, with no question first).
    const f = (w as typeof w & { _forfeit?: { freeBets: number; freeBetsCents: number; winningsCents: number; bonusCents: number; tickets: number } })._forfeit;
    if (f) {
      if (f.freeBets > 0)
        await this.notifications.notifyUser(userId, 'bonus', 'Free bets cancelled', `You asked for a withdrawal, so your ${f.freeBets} unused free bet${f.freeBets === 1 ? '' : 's'} (${formatUsd(f.freeBetsCents)}) ${f.freeBets === 1 ? 'was' : 'were'} cancelled.`, '/bonuses');
      const taken = f.bonusCents + f.winningsCents;
      if (taken > 0 || f.tickets > 0)
        await this.notifications.notifyUser(
          userId,
          'bonus',
          'Bonus money taken back',
          [
            taken > 0 ? `You asked for a withdrawal, so ${formatUsd(taken)} of bonus money and winnings from free bets or bonus money was taken back.` : 'You asked for a withdrawal.',
            f.tickets > 0 ? `${f.tickets} open ticket${f.tickets === 1 ? '' : 's'} paid with a free bet or bonus money ${f.tickets === 1 ? 'was' : 'were'} cancelled.` : '',
          ].filter(Boolean).join(' '),
          '/bonuses',
        );
    }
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
  /**
   * Staff approve (after sending it) or reject a withdrawal. When approving, staff may send less than
   * asked (EcoCash has no cents): `sentCents`. The rest goes straight back to the player's balance.
   */
  async decideWithdrawal(id: number, adminId: number, decision: 'approve' | 'reject', note: string | null, sentCents?: number) {
    const result = await this.db.transaction(async (tx) => {
      const [w] = await tx.select().from(withdrawals).where(eq(withdrawals.id, id)).for('update');
      if (!w) throw new NotFoundException('Withdrawal not found');
      if (w.status !== 'pending') throw new ConflictException({ message: `This withdrawal was already ${w.status === 'paid' ? 'approved' : 'rejected'}`, reason: 'already_decided' });
      const held = await this.wallet.systemAccountId('withdrawals_pending', tx);
      let sent: number | null = null;
      if (decision === 'approve') {
        sent = sentCents ?? w.amountCents;
        if (sent < 1 || sent > w.amountCents)
          throw new BadRequestException({ message: `The amount sent must be between $0.01 and ${formatUsd(w.amountCents)}`, reason: 'bad_sent_amount' });
        await this.mustPost(tx, {
          kind: 'adjustment',
          reference: withdrawalRef('paid', w),
          description: `Withdrawal #${w.id} sent to EcoCash${sent < w.amountCents ? ` (${formatUsd(sent)} of ${formatUsd(w.amountCents)})` : ''}`,
          adminId,
          legs: [
            { accountId: held, amountCents: -sent },
            { accountId: await this.wallet.systemAccountId('cash_out', tx), amountCents: sent },
          ],
        });
        // The part not sent (cents EcoCash can't send) goes back to the player's balance.
        if (sent < w.amountCents) {
          await this.mustPost(tx, {
            kind: 'withdrawal',
            reference: withdrawalRef('returned', w),
            description: `Withdrawal #${w.id}: ${formatUsd(w.amountCents - sent)} not sent, back in your balance`,
            adminId,
            legs: [
              { accountId: held, amountCents: -(w.amountCents - sent) },
              { accountId: await this.wallet.playerAccountId(w.userId, tx), amountCents: w.amountCents - sent },
            ],
          });
        }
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
        .set({ status: decision === 'approve' ? 'paid' : 'rejected', adminId, adminNote: note, sentCents: sent !== null && sent < w.amountCents ? sent : null, decidedAt: new Date(), updatedAt: new Date() })
        .where(eq(withdrawals.id, w.id))
        .returning();
      return saved!;
    });
    if (decision === 'approve') {
      const sentNow = result.sentCents ?? result.amountCents;
      const back = result.amountCents - sentNow;
      await this.notifications.notifyUser(
        result.userId,
        'withdrawal',
        'Withdrawal sent',
        `${formatUsd(sentNow)} has been sent to your EcoCash.${back > 0 ? ` The other ${formatUsd(back)} is back in your balance.` : ''}`,
        '/deposit?tab=withdraw',
      );
    }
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

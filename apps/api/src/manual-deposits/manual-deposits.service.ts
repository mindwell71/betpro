import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException, type OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, appSettings, asc, count, desc, eq, inArray, manualDepositAllocations, manualDeposits, sql, users, walletAccounts, type DbHandle } from '@betpro/db';
import { formatUsd, mobileMoneyNumber } from '@betpro/shared';
import { DB } from '../db/db.module';
import { WalletService, type Tx } from '../wallet/wallet.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FraudService } from '../fraud/fraud.service';
import { CommissionService } from '../agents/commission.service';
import { PromotionsService } from '../promotions/promotions.service';

const KEY = 'manualDeposits';
const CACHE_MS = process.env.NODE_ENV === 'test' ? 0 : 5_000;

export interface ManualDepositSettings {
  enabled: boolean;
  /** The EcoCash number players send money to (local format shown to players). */
  number: string;
  /** The registered name on that number, so players can check before sending. */
  accountName: string;
  /** All EcoCash numbers staff have saved; `number` is the one in use now (picked by staff). */
  numbers: { number: string; accountName: string }[];
  minCents: number;
  maxCents: number;
  /** Credit the amount at once (locked until checked) instead of after approval. */
  instantCredit: boolean;
  /** Biggest single deposit credited at once; bigger ones wait for approval. */
  instantMaxCents: number;
  /** Most unchecked money one player can have credited at once. */
  maxPendingCents: number;
  /** Most deposits waiting at once per player. */
  maxPendingCount: number;
  /** After this many rejected deposits a player's deposits are no longer credited before approval (0 = never stop). */
  noInstantAfterRejections: number;
}

export const DEFAULT_MANUAL_SETTINGS: ManualDepositSettings = {
  enabled: false,
  number: '',
  accountName: '',
  numbers: [],
  minCents: 100,
  maxCents: 50_000,
  instantCredit: true,
  instantMaxCents: 5_000,
  maxPendingCents: 10_000,
  maxPendingCount: 3,
  noInstantAfterRejections: 1,
};

export interface Check {
  key: 'reference' | 'amount' | 'receiver';
  ok: boolean;
  label: string;
}

type Row = typeof manualDeposits.$inferSelect;

export const normaliseReference = (v: string) => v.toUpperCase().replace(/\s+/g, '');
const smsHash = (sms: string) => createHash('sha256').update(sms.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex');
const digits = (v: string) => v.replace(/\D/g, '');

/** Reads the player's EcoCash SMS against what they typed. Nothing is decided on it alone: staff see the results. */
export function checkSms(sms: string, d: { reference: string; amountCents: number; receivingNumber: string; accountName: string; otherReceivers?: { number: string; accountName: string }[] }): Check[] {
  const flat = normaliseReference(sms);
  const amounts = [...sms.matchAll(/(?:USD|US\$|\$)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi)].map((m) => Math.round(Number(m[1]!.replace(/,/g, '')) * 100));
  const smsDigits = digits(sms);
  const last9 = (n: string) => digits(n).slice(-9);
  // Any of our saved numbers counts: a player may have paid the previous number just before staff switched.
  const receivers = [{ number: d.receivingNumber, accountName: d.accountName }, ...(d.otherReceivers ?? [])];
  const receiverOk = receivers.some((r) => (r.number && smsDigits.includes(last9(r.number))) || (r.accountName.length >= 3 && sms.toLowerCase().includes(r.accountName.toLowerCase())));
  return [
    { key: 'reference', ok: flat.includes(d.reference), label: 'The SMS contains the reference' },
    { key: 'amount', ok: amounts.includes(d.amountCents), label: `The SMS shows ${formatUsd(d.amountCents)}` },
    { key: 'receiver', ok: Boolean(receiverOk), label: 'The SMS names our EcoCash number or name' },
  ];
}

/** "t:12" (sports ticket) or "z:5" (Zoom / Virtual bet) from a ledger reference, and what the movement is. */
/**
 * Every ledger posting for a casino game (stakes, wins, refunds) must use a reference starting with
 * this, e.g. `casino:aviator:round:123`. Casino stakes are refused when they would use unchecked
 * EcoCash deposit money.
 */
export const CASINO_REFERENCE_PREFIX = 'casino:';

function betOf(reference: string): { key: string; stake: boolean } | null {
  let m = /^stake:ticket:(\d+)$/.exec(reference);
  if (m) return { key: `t:${m[1]}`, stake: true };
  m = /^zoom-stake:(\d+)$/.exec(reference);
  if (m) return { key: `z:${m[1]}`, stake: true };
  m = /^(?:payout|refund|oneloss|cashout|correction):ticket:(\d+)(?::|$)/.exec(reference);
  if (m) return { key: `t:${m[1]}`, stake: false };
  m = /^zoom-payout:(\d+)$/.exec(reference);
  if (m) return { key: `z:${m[1]}`, stake: false };
  return null;
}

/** The commission source id the agents module uses for a bet. */
const commissionTicketId = (betKey: string) => (betKey.startsWith('z:') ? `zoom-${betKey.slice(2)}` : betKey.slice(2));

/**
 * Manual EcoCash deposits. The player sends money to our number and reports it with the SMS; the
 * amount is credited at once (within limits) but stays LOCKED: it can be bet, not withdrawn. Every
 * stake spends locked money first; whatever those bets pay back is locked too, against the same
 * deposit. Approve: the lock is lifted. Reject: what is still locked (unspent deposit + winnings) is
 * taken back; money already lost stays lost.
 */
@Injectable()
export class ManualDepositsService implements OnModuleInit {
  private readonly logger = new Logger(ManualDepositsService.name);
  private cache: { at: number; value: ManualDepositSettings } | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(FraudService) private readonly fraud: FraudService,
    @Inject(CommissionService) private readonly commission: CommissionService,
    @Inject(PromotionsService) private readonly promotions: PromotionsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  onModuleInit() {
    this.wallet.onPlayerMovement((tx, e) => this.track(tx, e));
  }

  /* ---------------- settings ---------------- */

  async settings(): Promise<ManualDepositSettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const [row] = await this.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY));
    const value = { ...DEFAULT_MANUAL_SETTINGS, ...(row?.value as Partial<ManualDepositSettings> | undefined) };
    // Settings saved before the list existed: the single number becomes the first saved one.
    if (value.number && !value.numbers.some((n) => n.number === value.number)) value.numbers = [{ number: value.number, accountName: value.accountName }, ...value.numbers];
    this.cache = { at: Date.now(), value };
    return value;
  }

  async saveSettings(value: ManualDepositSettings, adminId: number) {
    if (value.enabled && !mobileMoneyNumber(value.number, 'ecocash')) throw new BadRequestException({ message: 'Enter the EcoCash number players pay to (077… or 078…)', reason: 'bad_number' });
    if (value.minCents > value.maxCents) throw new BadRequestException({ message: 'The minimum cannot be above the maximum', reason: 'bad_limits' });
    // Saved numbers: each must be a real EcoCash number; no duplicates. The number in use is always one of them.
    const saved: { number: string; accountName: string }[] = [];
    for (const n of [...(value.numbers ?? []), ...(value.number ? [{ number: value.number, accountName: value.accountName }] : [])]) {
      const local = mobileMoneyNumber(n.number, 'ecocash')?.local;
      if (!local) throw new BadRequestException({ message: `${n.number} is not an EcoCash number (077… or 078…)`, reason: 'bad_number' });
      if (!saved.some((x) => x.number === local)) saved.push({ number: local, accountName: n.accountName.trim() });
    }
    if (saved.length > 20) throw new BadRequestException({ message: 'Save at most 20 EcoCash numbers', reason: 'too_many_numbers' });
    const active = value.number ? mobileMoneyNumber(value.number, 'ecocash')!.local : '';
    const clean = { ...value, number: active, accountName: active ? saved.find((x) => x.number === active)!.accountName : '', numbers: saved };
    await this.db
      .insert(appSettings)
      .values({ key: KEY, value: clean, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: clean, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.cache = null;
    return clean;
  }

  /* ---------------- ledger tracking ---------------- */

  /** Runs inside every ledger transaction on a player's main balance. */
  private async track(tx: Tx, e: { userId: number; amountCents: number; kind: string; reference: string }) {
    if (e.reference.startsWith('manual')) return;
    if (e.reference.startsWith(CASINO_REFERENCE_PREFIX)) {
      // Casino games can only be played with checked money: a casino stake may never dip into
      // money from EcoCash deposits staff have not approved yet (nor what it has won).
      if (e.amountCents >= 0) return;
      const locked = await this.lockedCents(e.userId, tx);
      if (locked === 0) return;
      const [acc] = await tx.select({ b: walletAccounts.balanceCents }).from(walletAccounts).where(and(eq(walletAccounts.userId, e.userId), eq(walletAccounts.kind, 'player')));
      if ((acc?.b ?? 0) < locked)
        throw new BadRequestException({
          message: `Casino games can only be played with checked money. ${formatUsd(locked)} of your balance is from EcoCash deposits we are still checking; you can use it on sports until then.`,
          reason: 'unverified_funds',
        });
      return;
    }
    const bet = betOf(e.reference);
    if (!bet) return;
    if (bet.stake) {
      if (e.amountCents >= 0) return;
      const stake = -e.amountCents;
      const open = await tx
        .select()
        .from(manualDeposits)
        .where(and(eq(manualDeposits.userId, e.userId), eq(manualDeposits.status, 'pending'), sql`${manualDeposits.lockedCents} > 0`))
        .orderBy(asc(manualDeposits.id))
        .for('update');
      let left = stake;
      for (const d of open) {
        if (left <= 0) break;
        const take = Math.min(left, d.lockedCents);
        left -= take;
        await tx.update(manualDeposits).set({ lockedCents: d.lockedCents - take, spentCents: d.spentCents + take, updatedAt: new Date() }).where(eq(manualDeposits.id, d.id));
        await tx
          .insert(manualDepositAllocations)
          .values({ depositId: d.id, betKey: bet.key, stakeCents: stake, amountCents: take })
          .onConflictDoUpdate({ target: [manualDepositAllocations.depositId, manualDepositAllocations.betKey], set: { amountCents: sql`${manualDepositAllocations.amountCents} + ${take}` } });
      }
      return;
    }
    // Money coming back from (or a correction taking back from) a bet paid from unchecked deposits.
    const allocs = await tx.select().from(manualDepositAllocations).where(eq(manualDepositAllocations.betKey, bet.key));
    for (const a of allocs) {
      const share = Math.trunc((e.amountCents * a.amountCents) / a.stakeCents);
      if (share === 0) continue;
      const [d] = await tx.select().from(manualDeposits).where(eq(manualDeposits.id, a.depositId)).for('update');
      if (!d || d.userId !== e.userId) continue;
      await tx.update(manualDepositAllocations).set({ returnedCents: a.returnedCents + share }).where(eq(manualDepositAllocations.id, a.id));
      if (d.status === 'pending') {
        await tx
          .update(manualDeposits)
          .set({ lockedCents: Math.max(0, d.lockedCents + share), winningsCents: d.winningsCents + share, updatedAt: new Date() })
          .where(eq(manualDeposits.id, d.id));
      } else if (d.status === 'rejected' && share > 0) {
        // The deposit was rejected while this bet was open: what it pays back is not the player's.
        const account = await this.wallet.playerAccountId(e.userId, tx);
        const [acc] = await tx.execute<{ b: string }>(sql`select balance_cents as b from wallet_accounts where id = ${account}`);
        const take = Math.min(share, Math.max(0, Number(acc?.b ?? 0)));
        if (take > 0) {
          await this.wallet.post(tx, {
            kind: 'correction',
            reference: `manual-claw:${d.id}:${e.reference}`.slice(0, 100),
            description: `Rejected EcoCash deposit #${d.id}: winnings taken back`,
            legs: [
              { accountId: account, amountCents: -take },
              { accountId: await this.wallet.systemAccountId('cash_in', tx), amountCents: take },
            ],
          });
          await tx.update(manualDeposits).set({ reversedCents: d.reversedCents + take, winningsCents: d.winningsCents + share, updatedAt: new Date() }).where(eq(manualDeposits.id, d.id));
        }
      }
    }
  }

  /** Money in the player's balance that cannot be withdrawn yet (deposits being checked and their winnings). */
  /** What a player may play casino games with: their main balance less unchecked deposit money. */
  async casinoPlayableCents(userId: number): Promise<number> {
    const [acc] = await this.db.select({ b: walletAccounts.balanceCents }).from(walletAccounts).where(and(eq(walletAccounts.userId, userId), eq(walletAccounts.kind, 'player')));
    return Math.max(0, (acc?.b ?? 0) - (await this.lockedCents(userId)));
  }

  async lockedCents(userId: number, db: Tx | DbHandle['db'] = this.db): Promise<number> {
    const [r] = await db.execute<{ s: string }>(sql`select coalesce(sum(locked_cents), 0) as s from manual_deposits where user_id = ${userId} and status = 'pending'`);
    return Number(r?.s ?? 0);
  }

  /* ---------------- player ---------------- */

  async submit(userId: number, input: { amountUsd: number; senderPhone: string; reference: string; smsText: string; clientRequestId: string }) {
    const s = await this.settings();
    if (!s.enabled || !s.number) throw new ServiceUnavailableException({ message: 'EcoCash deposits by SMS are not available right now.', reason: 'manual_disabled' });
    const amountCents = Math.round(input.amountUsd * 100);
    if (amountCents < s.minCents) throw new BadRequestException({ message: `The minimum deposit is ${formatUsd(s.minCents)}`, reason: 'amount_too_low' });
    if (amountCents > s.maxCents) throw new BadRequestException({ message: `The maximum deposit is ${formatUsd(s.maxCents)}`, reason: 'amount_too_high' });
    const sender = mobileMoneyNumber(input.senderPhone, 'ecocash');
    if (!sender) throw new BadRequestException({ message: 'Enter the EcoCash number you sent from (077… or 078…)', reason: 'bad_phone' });
    const reference = normaliseReference(input.reference);
    if (!/^[A-Z0-9][A-Z0-9.\-/]{5,39}$/.test(reference)) throw new BadRequestException({ message: 'Enter the transaction reference exactly as it is in the SMS', reason: 'bad_reference' });
    const sms = input.smsText.trim().slice(0, 1000);
    if (sms.length < 20) throw new BadRequestException({ message: 'Paste the whole EcoCash confirmation SMS', reason: 'bad_sms' });

    const [existing] = await this.db.select().from(manualDeposits).where(and(eq(manualDeposits.userId, userId), eq(manualDeposits.clientRequestId, input.clientRequestId)));
    if (existing) return this.view(existing);
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, userId));
    if (u?.status !== 'active') throw new BadRequestException({ message: 'Your account must be verified before you can deposit', reason: 'not_active' });
    await this.fraud.assertNotFrozen(userId);

    const hash = smsHash(sms);
    const checks = checkSms(sms, { reference, amountCents, receivingNumber: s.number, accountName: s.accountName, otherReceivers: s.numbers });

    const row = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${7_330_000_000 + userId})`);
      const [dup] = await tx.select({ id: manualDeposits.id }).from(manualDeposits).where(sql`${manualDeposits.reference} = ${reference} or ${manualDeposits.smsHash} = ${hash}`).limit(1);
      if (dup) throw new ConflictException({ message: 'This EcoCash transaction has already been used for a deposit.', reason: 'duplicate_reference' });
      const [pending] = await tx.select({ n: count(), locked: sql<string>`coalesce(sum(${manualDeposits.lockedCents}), 0)` }).from(manualDeposits).where(and(eq(manualDeposits.userId, userId), eq(manualDeposits.status, 'pending')));
      if (Number(pending?.n ?? 0) >= s.maxPendingCount) throw new ConflictException({ message: `You already have ${s.maxPendingCount} EcoCash deposit${s.maxPendingCount === 1 ? '' : 's'} being checked. Please wait for them first.`, reason: 'too_many_pending' });
      const [rej] = await tx.select({ n: count() }).from(manualDeposits).where(and(eq(manualDeposits.userId, userId), eq(manualDeposits.status, 'rejected')));
      const blocked = s.noInstantAfterRejections > 0 && Number(rej?.n ?? 0) >= s.noInstantAfterRejections;
      const early =
        s.instantCredit && !blocked && amountCents <= s.instantMaxCents && Number(pending?.locked ?? 0) + amountCents <= s.maxPendingCents && checks.find((c) => c.key === 'reference')?.ok === true;
      const [d] = await tx
        .insert(manualDeposits)
        .values({ userId, amountCents, senderPhone: sender.e164, reference, smsText: sms, smsHash: hash, receivingNumber: s.number, creditedEarly: early, lockedCents: early ? amountCents : 0, checks, clientRequestId: input.clientRequestId })
        .returning();
      if (early) await this.credit(tx, d!, 'provisional');
      return d!;
    });
    await this.notifications
      .notifyUser(
        userId,
        'deposit',
        row.creditedEarly ? `${formatUsd(row.amountCents)} added: you can bet now` : 'EcoCash deposit received',
        row.creditedEarly
          ? `Your EcoCash deposit (ref ${row.reference}) is in your balance. You can bet with it now; it can be withdrawn once we have checked it.`
          : `We are checking your EcoCash deposit of ${formatUsd(row.amountCents)} (ref ${row.reference}). It will be added as soon as it is confirmed.`,
        '/deposit',
      )
      .catch(() => undefined);
    return this.view(row);
  }

  private async credit(tx: Tx, d: Row, when: 'provisional' | 'approved') {
    await this.wallet.post(tx, {
      kind: 'deposit',
      reference: `manual:${d.id}`,
      description: `EcoCash deposit ref ${d.reference}${when === 'provisional' ? ' (being checked)' : ''}`,
      legs: [
        { accountId: await this.wallet.systemAccountId('cash_in', tx), amountCents: -d.amountCents },
        { accountId: await this.wallet.playerAccountId(d.userId, tx), amountCents: d.amountCents },
      ],
    });
  }

  async forPlayer(userId: number) {
    const s = await this.settings();
    const rows = await this.db.select().from(manualDeposits).where(eq(manualDeposits.userId, userId)).orderBy(desc(manualDeposits.id)).limit(20);
    return {
      enabled: s.enabled && Boolean(s.number),
      number: s.enabled ? s.number : null,
      accountName: s.enabled ? s.accountName : null,
      minCents: s.minCents,
      maxCents: s.maxCents,
      lockedCents: await this.lockedCents(userId),
      deposits: rows.map((r) => this.view(r)),
    };
  }

  private view(r: Row) {
    return {
      id: r.id,
      amountCents: r.amountCents,
      reference: r.reference,
      senderPhone: r.senderPhone,
      status: r.status,
      creditedEarly: r.creditedEarly,
      lockedCents: r.lockedCents,
      reversedCents: r.reversedCents,
      note: r.status === 'rejected' ? r.adminNote : null,
      createdAt: r.createdAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null,
    };
  }

  /* ---------------- staff ---------------- */

  async list(status: 'pending' | 'approved' | 'rejected' | 'all', limit = 100) {
    const rows = await this.db
      .select({ d: manualDeposits, name: users.fullName, phone: users.phone })
      .from(manualDeposits)
      .innerJoin(users, eq(users.id, manualDeposits.userId))
      .where(status === 'all' ? undefined : eq(manualDeposits.status, status))
      .orderBy(status === 'pending' ? asc(manualDeposits.id) : desc(manualDeposits.id))
      .limit(limit);
    const ids = [...new Set(rows.map((r) => r.d.userId))];
    const history = ids.length
      ? await this.db
          .select({ userId: manualDeposits.userId, status: manualDeposits.status, n: count() })
          .from(manualDeposits)
          .where(inArray(manualDeposits.userId, ids))
          .groupBy(manualDeposits.userId, manualDeposits.status)
      : [];
    const of = (uid: number, st: string) => Number(history.find((h) => h.userId === uid && h.status === st)?.n ?? 0);
    return rows.map(({ d, name, phone }) => ({
      ...this.view(d),
      userId: d.userId,
      playerName: name,
      playerPhone: phone,
      smsText: d.smsText,
      receivingNumber: d.receivingNumber,
      checks: d.checks as Check[],
      spentCents: d.spentCents,
      winningsCents: d.winningsCents,
      adminNote: d.adminNote,
      playerApproved: of(d.userId, 'approved'),
      playerRejected: of(d.userId, 'rejected'),
    }));
  }

  async pendingCount() {
    const [r] = await this.db.select({ n: count() }).from(manualDeposits).where(eq(manualDeposits.status, 'pending'));
    return Number(r?.n ?? 0);
  }

  /** Confirmed against the real EcoCash statement: the lock is lifted (credited now if it was waiting). */
  async approve(id: number, adminId: number, note: string | null) {
    const d = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(manualDeposits).where(eq(manualDeposits.id, id)).for('update');
      if (!row) throw new NotFoundException({ message: 'Deposit not found', reason: 'not_found' });
      if (row.status !== 'pending') throw new ConflictException({ message: `This deposit was already ${row.status}`, reason: 'already_decided' });
      if (!row.creditedEarly) await this.credit(tx, row, 'approved');
      const [done] = await tx
        .update(manualDeposits)
        .set({ status: 'approved', lockedCents: 0, adminId, adminNote: note, decidedAt: new Date(), updatedAt: new Date() })
        .where(eq(manualDeposits.id, id))
        .returning();
      return done!;
    });
    // Promotions and agent first-deposit commission only ever come from confirmed money.
    const first = await this.isFirstDeposit(d);
    const ref = `manual:${d.id}`;
    await this.commission.onDeposit({ customerId: d.userId, depositId: ref, amountCents: d.amountCents, isFirstDeposit: first }).catch((e) => this.logger.error(`Commission on ${ref}: ${(e as Error).message}`));
    await this.promotions.onDeposit({ userId: d.userId, depositRef: ref, amountCents: d.amountCents, isFirstDeposit: first }).catch((e) => this.logger.error(`Promotions on ${ref}: ${(e as Error).message}`));
    await this.notifications
      .notifyUser(d.userId, 'deposit', 'EcoCash deposit confirmed', `Your deposit of ${formatUsd(d.amountCents)} (ref ${d.reference}) is confirmed${d.creditedEarly ? ' and can now be withdrawn' : ' and is in your balance'}.`, '/deposit')
      .catch(() => undefined);
    return d;
  }

  private async isFirstDeposit(d: Row) {
    const [other] = await this.db.execute<{ n: string }>(sql`
      select count(*) as n from ledger_entries e
      join ledger_transactions t on t.id = e.transaction_id
      join wallet_accounts a on a.id = e.account_id and a.kind = 'player' and a.user_id = ${d.userId}
      where t.kind = 'deposit' and e.amount_cents > 0 and t.reference not like 'manual:%'`);
    const [manual] = await this.db.select({ n: count() }).from(manualDeposits).where(and(eq(manualDeposits.userId, d.userId), eq(manualDeposits.status, 'approved'), sql`${manualDeposits.id} <> ${d.id}`));
    return Number(other?.n ?? 0) === 0 && Number(manual?.n ?? 0) === 0;
  }

  /** Not found on the EcoCash statement: what is still locked is taken back; money already lost stays lost. */
  async reject(id: number, adminId: number, reason: string) {
    const { d, betKeys } = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(manualDeposits).where(eq(manualDeposits.id, id)).for('update');
      if (!row) throw new NotFoundException({ message: 'Deposit not found', reason: 'not_found' });
      if (row.status !== 'pending') throw new ConflictException({ message: `This deposit was already ${row.status}`, reason: 'already_decided' });
      let reversed = 0;
      if (row.creditedEarly && row.lockedCents > 0) {
        const account = await this.wallet.playerAccountId(row.userId, tx);
        const [acc] = await tx.execute<{ b: string }>(sql`select balance_cents as b from wallet_accounts where id = ${account} for update`);
        reversed = Math.min(row.lockedCents, Math.max(0, Number(acc?.b ?? 0)));
        if (reversed > 0)
          await this.wallet.post(tx, {
            kind: 'correction',
            reference: `manual-reverse:${row.id}`,
            description: `EcoCash deposit ref ${row.reference} rejected: taken back`,
            adminId,
            legs: [
              { accountId: account, amountCents: -reversed },
              { accountId: await this.wallet.systemAccountId('cash_in', tx), amountCents: reversed },
            ],
          });
      }
      const [done] = await tx
        .update(manualDeposits)
        .set({ status: 'rejected', lockedCents: 0, reversedCents: row.reversedCents + reversed, adminId, adminNote: reason, decidedAt: new Date(), updatedAt: new Date() })
        .where(eq(manualDeposits.id, id))
        .returning();
      // The money never arrived: it no longer counts as a deposit anywhere (reports, first deposits,
      // agent figures, promotions). The movement stays in the ledger, marked as rejected.
      await tx.execute(sql`update ledger_transactions set kind = 'correction', description = coalesce(description, '') || ' - REJECTED, not a deposit' where reference = ${`manual:${row.id}`} and kind = 'deposit'`);
      const allocs = await tx.select({ betKey: manualDepositAllocations.betKey }).from(manualDepositAllocations).where(eq(manualDepositAllocations.depositId, id));
      return { d: done!, betKeys: allocs.map((a) => a.betKey) };
    });
    // Agents earn nothing on bets made with money that never arrived.
    for (const k of betKeys) await this.commission.onTicketVoided(commissionTicketId(k)).catch(() => undefined);
    await this.notifications
      .notifyUser(
        d.userId,
        'deposit',
        'EcoCash deposit not confirmed',
        `We could not find your EcoCash payment of ${formatUsd(d.amountCents)} (ref ${d.reference}).${d.reversedCents ? ` ${formatUsd(d.reversedCents)} has been taken back from your balance.` : ''} Reason: ${reason}`,
        '/deposit',
      )
      .catch(() => undefined);
    return d;
  }
}

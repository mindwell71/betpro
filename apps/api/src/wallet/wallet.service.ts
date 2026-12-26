import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNull,
  ledgerEntries,
  ledgerTransactions,
  sql,
  walletAccounts,
  type Database,
  type DbHandle,
} from '@betpro/db';
import { DB } from '../db/db.module';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Called inside the ledger transaction for every movement on a player's main account. */
export type PlayerMovementHook = (tx: Tx, e: { userId: number; amountCents: number; kind: TxnKind; reference: string }) => Promise<void>;
export type TxnKind = 'worker_salary' | 'deposit' | 'withdrawal' | 'stake' | 'payout' | 'refund' | 'adjustment' | 'commission' | 'bonus' | 'cashout' | 'bonus_stake' | 'bonus_refund' | 'bonus_expired' | 'correction' | 'agent_payout' | 'casino_bet' | 'casino_win' | 'casino_refund';
export type SystemAccount = 'house' | 'cash_in' | 'adjustments' | 'promotions' | 'paynow' | 'withdrawals_pending' | 'cash_out' | 'casino';

export class InsufficientFunds extends BadRequestException {
  constructor(public readonly balanceCents: number) {
    super({ message: 'Your balance is too low for this stake.', reason: 'insufficient_funds', balanceCents });
  }
}

export interface PostResult {
  duplicate: boolean;
  transactionId: number | null;
}

/**
 * Double-entry wallet. Every movement is a transaction whose legs add up to zero, posted inside
 * a database transaction with the affected accounts locked (FOR UPDATE, in id order to avoid
 * deadlocks). A player account can never go below zero (also enforced by a CHECK constraint),
 * and each transaction's `reference` is unique, so retrying a movement never applies it twice.
 */
@Injectable()
export class WalletService {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  private get db() {
    return this.handle.db;
  }

  /** The player's account id, creating the account on first use. */
  async playerAccountId(userId: number, tx: Tx | Database = this.db): Promise<number> {
    await tx.insert(walletAccounts).values({ kind: 'player', userId }).onConflictDoNothing();
    const [row] = await tx.select({ id: walletAccounts.id }).from(walletAccounts).where(and(eq(walletAccounts.userId, userId), eq(walletAccounts.kind, 'player')));
    return row!.id;
  }

  /** The player's bonus account (bonus money for bonus tickets), creating it on first use. */
  async bonusAccountId(userId: number, tx: Tx | Database = this.db): Promise<number> {
    await tx.insert(walletAccounts).values({ kind: 'player_bonus', userId }).onConflictDoNothing();
    const [row] = await tx.select({ id: walletAccounts.id }).from(walletAccounts).where(and(eq(walletAccounts.userId, userId), eq(walletAccounts.kind, 'player_bonus')));
    return row!.id;
  }

  async systemAccountId(kind: SystemAccount, tx: Tx | Database = this.db): Promise<number> {
    await tx.insert(walletAccounts).values({ kind }).onConflictDoNothing();
    const [row] = await tx
      .select({ id: walletAccounts.id })
      .from(walletAccounts)
      .where(and(eq(walletAccounts.kind, kind), isNull(walletAccounts.userId)));
    return row!.id;
  }

  /**
   * Posts a balanced transaction inside the caller's database transaction.
   * Returns `duplicate: true` (and changes nothing) if the reference was already posted.
   */
  async post(
    tx: Tx,
    t: { kind: TxnKind; reference: string; description?: string; adminId?: number; legs: { accountId: number; amountCents: number }[]; allowNegative?: boolean },
  ): Promise<PostResult> {
    const total = t.legs.reduce((s, l) => s + l.amountCents, 0);
    if (t.legs.length < 2 || total !== 0 || t.legs.some((l) => !Number.isSafeInteger(l.amountCents) || l.amountCents === 0)) {
      throw new Error(`Unbalanced or invalid ledger transaction ${t.reference}`);
    }
    const [txn] = await tx
      .insert(ledgerTransactions)
      .values({ kind: t.kind, reference: t.reference, description: t.description ?? null, adminId: t.adminId ?? null })
      .onConflictDoNothing()
      .returning({ id: ledgerTransactions.id });
    if (!txn) return { duplicate: true, transactionId: null };

    const ids = [...new Set(t.legs.map((l) => l.accountId))].sort((a, b) => a - b);
    const locked = await tx.select().from(walletAccounts).where(inArray(walletAccounts.id, ids)).orderBy(walletAccounts.id).for('update');
    const balances = new Map(locked.map((a) => [a.id, { balance: a.balanceCents, kind: a.kind }]));

    for (const leg of t.legs) {
      const acc = balances.get(leg.accountId);
      if (!acc) throw new Error(`Unknown wallet account ${leg.accountId}`);
      const next = acc.balance + leg.amountCents;
      // Only a settlement correction may take a player below zero (winnings paid in error and already spent).
      if ((acc.kind === 'player' || acc.kind === 'player_bonus') && next < 0 && !t.allowNegative) throw new InsufficientFunds(acc.balance);
      acc.balance = next;
      await tx.insert(ledgerEntries).values({ transactionId: txn.id, accountId: leg.accountId, amountCents: leg.amountCents, balanceAfterCents: next });
    }
    for (const [id, acc] of balances) {
      await tx.update(walletAccounts).set({ balanceCents: acc.balance }).where(eq(walletAccounts.id, id));
    }
    if (this.hooks.length) {
      for (const leg of t.legs) {
        const acc = locked.find((a) => a.id === leg.accountId);
        if (acc?.kind !== 'player' || acc.userId === null) continue;
        for (const h of this.hooks) await h(tx, { userId: acc.userId, amountCents: leg.amountCents, kind: t.kind, reference: t.reference });
      }
    }
    return { duplicate: false, transactionId: txn.id };
  }

  private readonly hooks: PlayerMovementHook[] = [];

  /** Registers a hook run inside every ledger transaction that moves a player's main balance. */
  onPlayerMovement(hook: PlayerMovementHook) {
    this.hooks.push(hook);
  }

  /** Convenience: move money between two accounts in its own database transaction. */
  async transfer(t: { kind: TxnKind; reference: string; fromAccountId: number; toAccountId: number; amountCents: number; description?: string; adminId?: number }) {
    if (!Number.isSafeInteger(t.amountCents) || t.amountCents <= 0) throw new BadRequestException('Amount must be positive');
    return this.db.transaction((tx) =>
      this.post(tx, {
        kind: t.kind,
        reference: t.reference,
        description: t.description,
        adminId: t.adminId,
        legs: [
          { accountId: t.fromAccountId, amountCents: -t.amountCents },
          { accountId: t.toAccountId, amountCents: t.amountCents },
        ],
      }),
    );
  }

  async balanceCents(userId: number): Promise<number> {
    const [row] = await this.db.select({ b: walletAccounts.balanceCents }).from(walletAccounts).where(and(eq(walletAccounts.userId, userId), eq(walletAccounts.kind, 'player')));
    return row?.b ?? 0;
  }

  async bonusBalanceCents(userId: number): Promise<number> {
    const [row] = await this.db.select({ b: walletAccounts.balanceCents }).from(walletAccounts).where(and(eq(walletAccounts.userId, userId), eq(walletAccounts.kind, 'player_bonus')));
    return row?.b ?? 0;
  }

  /** A player's own movements, newest first. */
  async history(userId: number, page: number, pageSize: number) {
    const accountId = await this.playerAccountId(userId);
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          id: ledgerEntries.id,
          amountCents: ledgerEntries.amountCents,
          balanceAfterCents: ledgerEntries.balanceAfterCents,
          createdAt: ledgerEntries.createdAt,
          kind: ledgerTransactions.kind,
          reference: ledgerTransactions.reference,
          description: ledgerTransactions.description,
        })
        .from(ledgerEntries)
        .innerJoin(ledgerTransactions, eq(ledgerTransactions.id, ledgerEntries.transactionId))
        .where(eq(ledgerEntries.accountId, accountId))
        .orderBy(desc(ledgerEntries.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(ledgerEntries).where(eq(ledgerEntries.accountId, accountId)),
    ]);
    return { data: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })), total: Number(total!.n), page, pageSize };
  }

  /** Whether a player has ever made a deposit (for first-deposit commission). */
  async depositCount(userId: number, tx: Tx | Database = this.db): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(ledgerEntries)
      .innerJoin(ledgerTransactions, eq(ledgerTransactions.id, ledgerEntries.transactionId))
      .innerJoin(walletAccounts, eq(walletAccounts.id, ledgerEntries.accountId))
      .where(and(eq(walletAccounts.userId, userId), eq(walletAccounts.kind, 'player'), eq(ledgerTransactions.kind, 'deposit'), sql`${ledgerEntries.amountCents} > 0`));
    return Number(row!.n);
  }

  /** Sanity check used by tests and monitoring: all balances sum to zero across the ledger. */
  async ledgerIsBalanced(): Promise<boolean> {
    const [a] = await this.db.select({ s: sql<number>`coalesce(sum(${walletAccounts.balanceCents}), 0)::bigint` }).from(walletAccounts);
    const [e] = await this.db.select({ s: sql<number>`coalesce(sum(${ledgerEntries.amountCents}), 0)::bigint` }).from(ledgerEntries);
    return Number(a!.s) === 0 && Number(e!.s) === 0;
  }
}

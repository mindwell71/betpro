import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, bonusGrants, count, desc, eq, freeSpins, gt, isNull, lte, sql, tickets, users, type Database, type DbHandle } from '@betpro/db';
import { formatUsd } from '@betpro/shared';
import { DB } from '../db/db.module';
import { SettingsService } from '../settings/settings.module';
import { WalletService, type Tx } from './wallet.service';

const DAY = 86_400_000;

/**
 * The bonus account: bonus money kept apart from the main balance, used only on bonus tickets.
 *
 * Every bonus is a grant with an expiry. Bonus tickets spend the grants that expire first; a void
 * bonus ticket gives the money back (as a grant expiring when the spent money would have); what is
 * left of a grant when it expires is removed. The bonus account balance in the ledger always equals
 * the sum of remaining amounts of active grants, because both change in the same transaction.
 *
 * Bonus money comes from (and returns to) the "promotions" account: it is not real money until a
 * bonus ticket wins, and then the winnings are paid from the house to the main balance.
 */

/** Bonus money is staked all at once, on one ticket. */
export function bonusAllAtOnce(requiredCents: number) {
  return new BadRequestException({
    message: `Bonus money must be staked all at once. Set your stake to ${formatUsd(requiredCents)} (your whole bonus).`,
    reason: 'bonus_all_at_once',
    requiredStakeCents: requiredCents,
  });
}

/** Wagering requirements came back on this date; bonuses given before it have none. */
const WAGERING_BACK_AT = '2027-01-02T00:00:00Z';

@Injectable()
export class BonusService {
  private readonly logger = new Logger('Bonus');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** Puts bonus money in a player's bonus account (inside the caller's transaction). False if this reference was already given. */
  async credit(tx: Tx, g: { userId: number; amountCents: number; source: string; reference: string; adminId?: number; expiresAt?: Date; wageringRequiredCents?: number }): Promise<boolean> {
    if (!Number.isSafeInteger(g.amountCents) || g.amountCents <= 0) throw new BadRequestException('Bonus amount must be positive');
    const expiresAt = g.expiresAt ?? new Date(Date.now() + this.settings.betting.bonusExpiryHours * 3_600_000);
    const [row] = await tx
      .insert(bonusGrants)
      .values({
        userId: g.userId,
        amountCents: g.amountCents,
        remainingCents: g.amountCents,
        expiresAt,
        source: g.source.slice(0, 120),
        reference: g.reference.slice(0, 100),
        createdByAdminId: g.adminId ?? null,
        // Deposit bonuses with a wagering requirement (admin: Deposit bonus): bonus-ticket winnings
        // stay locked in the bonus account until the player has staked this much. 0 = none.
        wageringRequiredCents: Math.max(0, Math.round(g.wageringRequiredCents ?? 0)),
      })
      .onConflictDoNothing()
      .returning({ id: bonusGrants.id });
    if (!row) return false;
    const posted = await this.wallet.post(tx, {
      kind: 'bonus',
      reference: `bonus-grant:${row.id}-${expiresAt.getTime()}`,
      description: g.source.slice(0, 200),
      adminId: g.adminId,
      legs: [
        { accountId: await this.wallet.systemAccountId('promotions', tx), amountCents: -g.amountCents },
        { accountId: await this.wallet.bonusAccountId(g.userId, tx), amountCents: g.amountCents },
      ],
    });
    if (posted.duplicate) throw new ConflictException({ message: 'This bonus was already recorded', reason: 'duplicate_movement' });
    return true;
  }

  /** Bonus money the player can stake right now (unexpired, unused). */
  async spendableCents(db: Tx | Database, userId: number): Promise<number> {
    const [row] = await db
      .select({ cents: sql<string>`coalesce(sum(${bonusGrants.remainingCents}), 0)` })
      .from(bonusGrants)
      .where(and(eq(bonusGrants.userId, userId), eq(bonusGrants.status, 'active'), gt(bonusGrants.expiresAt, new Date()), gt(bonusGrants.remainingCents, 0)));
    return Number(row?.cents ?? 0);
  }

  /**
   * The stake a bonus ticket must have: bonus money is staked all at once, so the whole bonus
   * balance (or the maximum stake per ticket, if the bonus is bigger than that).
   */
  static requiredBonusStake(availableCents: number, maxStakeCents: number) {
    return Math.min(availableCents, maxStakeCents);
  }

  /**
   * Takes a bonus ticket's stake from the bonus account, spending the soonest-expiring bonus first.
   * With `allAtOnce`, the stake must be the whole bonus balance (checked under the row locks).
   * Returns when the spent money would have expired (for a refund if the ticket is void).
   */
  async spend(tx: Tx, userId: number, amountCents: number, ticketId: number, allAtOnce?: { maxStakeCents: number }): Promise<Date> {
    const now = new Date();
    const grants = await tx
      .select()
      .from(bonusGrants)
      .where(and(eq(bonusGrants.userId, userId), eq(bonusGrants.status, 'active'), gt(bonusGrants.expiresAt, now), gt(bonusGrants.remainingCents, 0)))
      .orderBy(asc(bonusGrants.expiresAt), asc(bonusGrants.id))
      .for('update');
    const available = grants.reduce((s, g) => s + g.remainingCents, 0);
    if (available < amountCents) throw new BadRequestException({ message: `Your bonus balance is ${formatUsd(available)}. Lower your stake.`, reason: 'insufficient_bonus' });
    if (allAtOnce) {
      const required = BonusService.requiredBonusStake(available, allAtOnce.maxStakeCents);
      if (amountCents !== required) throw bonusAllAtOnce(required);
    }
    let left = amountCents;
    let latest = grants[0]!.expiresAt;
    for (const g of grants) {
      if (left === 0) break;
      const take = Math.min(left, g.remainingCents);
      left -= take;
      latest = g.expiresAt;
      await tx
        .update(bonusGrants)
        .set({ remainingCents: g.remainingCents - take, status: g.remainingCents - take === 0 ? 'used' : 'active', updatedAt: now })
        .where(eq(bonusGrants.id, g.id));
    }
    const posted = await this.wallet.post(tx, {
      kind: 'bonus_stake',
      reference: `bonus-stake:ticket:${ticketId}`,
      description: `Bonus stake on ticket #${ticketId}`,
      legs: [
        { accountId: await this.wallet.bonusAccountId(userId, tx), amountCents: -amountCents },
        { accountId: await this.wallet.systemAccountId('promotions', tx), amountCents },
      ],
    });
    if (posted.duplicate) throw new ConflictException({ message: 'This ticket was already paid for', reason: 'duplicate_movement' });
    return latest;
  }

  /** A void bonus ticket: the bonus stake goes back to the bonus account (until it would have expired, at least a day). */
  async refund(tx: Tx, userId: number, amountCents: number, ticketId: number, expiresAt: Date | null) {
    const until = new Date(Math.max(expiresAt?.getTime() ?? 0, Date.now() + DAY));
    const [row] = await tx
      .insert(bonusGrants)
      .values({ userId, amountCents, remainingCents: amountCents, expiresAt: until, source: `Void bonus ticket #${ticketId}`, reference: `bonus-refund:ticket:${ticketId}` })
      .onConflictDoNothing()
      .returning({ id: bonusGrants.id });
    if (!row) return;
    await this.wallet.post(tx, {
      kind: 'bonus_refund',
      reference: `bonus-refund:ticket:${ticketId}`,
      description: `Bonus stake returned: ticket #${ticketId} was void`,
      legs: [
        { accountId: await this.wallet.systemAccountId('promotions', tx), amountCents: -amountCents },
        { accountId: await this.wallet.bonusAccountId(userId, tx), amountCents },
      ],
    });
  }

  /* ---------------- wagering (e.g. 100% deposit bonus, 3x) ---------------- */

  /**
   * The player's open wagering bonuses, oldest first: wagering not complete, not expired, not
   * cancelled or released. Locked winnings (child grants) belong to these.
   */
  private async openWagering(tx: Tx | Database, userId: number, opts: { lock?: boolean; placedBefore?: Date } = {}) {
    const q = tx
      .select()
      .from(bonusGrants)
      .where(
        and(
          eq(bonusGrants.userId, userId),
          sql`${bonusGrants.parentGrantId} is null`,
          sql`${bonusGrants.status} in ('active', 'used')`,
          sql`${bonusGrants.wageringRequiredCents} > ${bonusGrants.wageredCents}`,
          gt(bonusGrants.expiresAt, new Date()),
          opts.placedBefore ? lte(bonusGrants.createdAt, opts.placedBefore) : undefined,
        ),
      )
      .orderBy(asc(bonusGrants.createdAt), asc(bonusGrants.id));
    return opts.lock ? q.for('update') : q;
  }

  /** What a wagering bonus still holds: its own remaining bonus and the locked winnings won with it. */
  private async groupMoney(tx: Tx | Database, parentId: number) {
    const rows = await tx
      .select({ id: bonusGrants.id, parent: bonusGrants.parentGrantId, remaining: bonusGrants.remainingCents, status: bonusGrants.status })
      .from(bonusGrants)
      .where(sql`(${bonusGrants.id} = ${parentId} or ${bonusGrants.parentGrantId} = ${parentId}) and ${bonusGrants.status} in ('active', 'used')`);
    const bonusCents = rows.filter((r) => r.parent === null).reduce((a, r) => a + r.remaining, 0);
    return { rows, bonusCents, winningsCents: rows.filter((r) => r.parent !== null).reduce((a, r) => a + r.remaining, 0) };
  }

  /**
   * A winning bonus ticket while a wagering bonus is open: the winnings stay in the bonus account,
   * locked to that bonus until its wagering is complete. False = no open wagering bonus (pay to the main balance).
   */
  async lockWinnings(tx: Tx, userId: number, amountCents: number, ticketId: number): Promise<boolean> {
    const [group] = await this.openWagering(tx, userId, { lock: true });
    if (!group || amountCents <= 0) return false;
    const [row] = await tx
      .insert(bonusGrants)
      .values({
        userId,
        amountCents,
        remainingCents: amountCents,
        expiresAt: group.expiresAt,
        source: `Winnings from bonus ticket #${ticketId} (locked until wagering is complete)`.slice(0, 120),
        reference: `bonus-win:ticket:${ticketId}`,
        parentGrantId: group.id,
      })
      .onConflictDoNothing()
      .returning({ id: bonusGrants.id });
    if (!row) return true; // already locked (retry)
    await this.wallet.post(tx, {
      kind: 'payout',
      reference: `payout:ticket:${ticketId}`,
      description: `Winnings from bonus ticket #${ticketId} (locked in the bonus account until wagering is complete)`,
      legs: [
        { accountId: await this.wallet.systemAccountId('house', tx), amountCents: -amountCents },
        { accountId: await this.wallet.bonusAccountId(userId, tx), amountCents },
      ],
    });
    return true;
  }

  /**
   * A settled ticket (won or lost) counts towards the oldest open wagering bonus given before it was
   * placed, if it meets the bonus ticket rules. Free bets, void and cashed-out tickets never count.
   * When wagering is complete, the bonus and its locked winnings move to the main balance.
   */
  async recordWagering(
    tx: Tx,
    t: { id: number; userId: number; stakeCents: number; placedAt: Date; freeBetId: number | null; status: 'won' | 'lost'; unitOddsMilli: number[] },
  ): Promise<{ releasedCents: number } | null> {
    if (t.freeBetId !== null) return null;
    const s = this.settings.betting;
    const odds = t.unitOddsMilli;
    const total = odds.reduce((a, o) => (a * o) / 1000, 1000);
    if (odds.length < s.bonusMinSelections || odds.length > s.bonusMaxSelections || odds.some((o) => o < s.bonusMinSelectionOddsMilli) || total < s.bonusMinTotalOddsMilli) return null;
    const [group] = await this.openWagering(tx, t.userId, { lock: true, placedBefore: t.placedAt });
    if (!group) return null;
    const wagered = group.wageredCents + t.stakeCents;
    await tx.update(bonusGrants).set({ wageredCents: wagered, updatedAt: new Date() }).where(eq(bonusGrants.id, group.id));
    await tx.update(tickets).set({ wageringGrantId: group.id }).where(eq(tickets.id, t.id));
    if (wagered < group.wageringRequiredCents) return null;
    return { releasedCents: await this.release(tx, group.id, t.userId) };
  }

  /** Wagering complete: the bonus and its locked winnings become real money in the main balance. */
  private async release(tx: Tx, parentId: number, userId: number): Promise<number> {
    const { rows, bonusCents, winningsCents } = await this.groupMoney(tx, parentId);
    const total = bonusCents + winningsCents;
    if (total > 0) {
      await this.wallet.post(tx, {
        kind: 'bonus',
        reference: `bonus-release:${parentId}`,
        description: 'Bonus released: wagering complete',
        legs: [
          { accountId: await this.wallet.bonusAccountId(userId, tx), amountCents: -total },
          { accountId: await this.wallet.playerAccountId(userId, tx), amountCents: total },
        ],
      });
    }
    for (const r of rows) await tx.update(bonusGrants).set({ status: 'converted', remainingCents: 0, updatedAt: new Date() }).where(eq(bonusGrants.id, r.id));
    return total;
  }

  /** Open wagering bonuses that still hold money (for the withdrawal warning and My bonuses). */
  async wageringSummary(userId: number, tx: Tx | Database = this.db) {
    const out: { id: number; source: string; bonusCents: number; winningsCents: number; requiredCents: number; wageredCents: number; expiresAt: string }[] = [];
    for (const g of await this.openWagering(tx, userId)) {
      const m = await this.groupMoney(tx, g.id);
      if (m.bonusCents + m.winningsCents > 0)
        out.push({ id: g.id, source: g.source, bonusCents: m.bonusCents, winningsCents: m.winningsCents, requiredCents: g.wageringRequiredCents, wageredCents: g.wageredCents, expiresAt: g.expiresAt.toISOString() });
    }
    return out;
  }

  /** A withdrawal requested before wagering is complete: the remaining bonus and its winnings are forfeited. */
  async cancelWagering(tx: Tx, userId: number): Promise<{ bonusCents: number; winningsCents: number }> {
    let bonusCents = 0;
    let winningsCents = 0;
    for (const g of await this.openWagering(tx, userId, { lock: true })) {
      const m = await this.groupMoney(tx, g.id);
      const total = m.bonusCents + m.winningsCents;
      if (total > 0) {
        await this.wallet.post(tx, {
          kind: 'bonus_expired',
          reference: `bonus-cancelled:${g.id}`,
          description: 'Bonus cancelled: withdrawal requested before wagering was complete',
          legs: [
            { accountId: await this.wallet.bonusAccountId(userId, tx), amountCents: -total },
            { accountId: await this.wallet.systemAccountId('promotions', tx), amountCents: total },
          ],
        });
      }
      for (const r of m.rows) await tx.update(bonusGrants).set({ status: 'cancelled', remainingCents: 0, updatedAt: new Date() }).where(eq(bonusGrants.id, r.id));
      bonusCents += m.bonusCents;
      winningsCents += m.winningsCents;
    }
    return { bonusCents, winningsCents };
  }

  /**
   * Staff take bonus back: up to `amountCents` of the player's own bonus money (soonest-expiring
   * first), never locked winnings, deposits or winnings in the main balance. Returns what was taken.
   * The same reference never takes twice.
   */
  async takeBack(tx: Tx, g: { userId: number; amountCents: number; reference: string; reason: string; adminId?: number }): Promise<number> {
    if (!Number.isSafeInteger(g.amountCents) || g.amountCents <= 0) throw new BadRequestException('Amount must be positive');
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`bonus-take:${g.userId}`}))`);
    const grants = await tx
      .select()
      .from(bonusGrants)
      .where(and(eq(bonusGrants.userId, g.userId), eq(bonusGrants.status, 'active'), isNull(bonusGrants.parentGrantId), gt(bonusGrants.remainingCents, 0), gt(bonusGrants.expiresAt, new Date())))
      .orderBy(asc(bonusGrants.expiresAt), asc(bonusGrants.id))
      .for('update');
    let left = g.amountCents;
    const cuts: { id: number; take: number; remaining: number }[] = [];
    for (const x of grants) {
      if (left <= 0) break;
      const take = Math.min(left, x.remainingCents);
      cuts.push({ id: x.id, take, remaining: x.remainingCents - take });
      left -= take;
    }
    const total = g.amountCents - left;
    if (total <= 0) return 0;
    const posted = await this.wallet.post(tx, {
      kind: 'bonus_expired',
      reference: g.reference.slice(0, 100),
      description: `Bonus taken back: ${g.reason}`.slice(0, 200),
      adminId: g.adminId,
      legs: [
        { accountId: await this.wallet.bonusAccountId(g.userId, tx), amountCents: -total },
        { accountId: await this.wallet.systemAccountId('promotions', tx), amountCents: total },
      ],
    });
    if (posted.duplicate) return 0; // already taken back
    for (const c of cuts) {
      await tx
        .update(bonusGrants)
        .set({ remainingCents: c.remaining, ...(c.remaining === 0 ? { status: 'cancelled' as const } : {}), updatedAt: new Date() })
        .where(eq(bonusGrants.id, c.id));
    }
    return total;
  }

  /**
   * Bonuses given while wagering requirements existed: close their wagering and move any locked
   * winnings to the main balance (winnings from bonus tickets are now always withdrawable).
   * Unused bonus money stays bonus money. Safe to run again: each grant is handled once.
   */
  async closeOldWagering(): Promise<number> {
    const open = await this.db
      .select({ id: bonusGrants.id })
      .from(bonusGrants)
      // Only bonuses from before wagering came back (2 January 2027): newer ones keep their requirement.
      .where(sql`${bonusGrants.parentGrantId} is null and ${bonusGrants.wageringRequiredCents} > ${bonusGrants.wageredCents} and ${bonusGrants.createdAt} < ${WAGERING_BACK_AT}`)
      .limit(500);
    for (const o of open) {
      await this.db.transaction(async (tx) => {
        const [g] = await tx.select().from(bonusGrants).where(eq(bonusGrants.id, o.id)).for('update');
        if (!g || g.wageringRequiredCents <= g.wageredCents) return;
        const won = await tx
          .select()
          .from(bonusGrants)
          .where(sql`${bonusGrants.parentGrantId} = ${g.id} and ${bonusGrants.status} in ('active', 'used')`)
          .for('update');
        const total = won.reduce((a, r) => a + r.remainingCents, 0);
        if (total > 0) {
          await this.wallet.post(tx, {
            kind: 'bonus',
            reference: `bonus-winnings-unlocked:${g.id}`,
            description: 'Bonus ticket winnings moved to your main balance (no wagering requirement)',
            legs: [
              { accountId: await this.wallet.bonusAccountId(g.userId, tx), amountCents: -total },
              { accountId: await this.wallet.playerAccountId(g.userId, tx), amountCents: total },
            ],
          });
        }
        for (const r of won) await tx.update(bonusGrants).set({ status: 'converted', remainingCents: 0, updatedAt: new Date() }).where(eq(bonusGrants.id, r.id));
        await tx.update(bonusGrants).set({ wageringRequiredCents: g.wageredCents, updatedAt: new Date() }).where(eq(bonusGrants.id, g.id));
      });
    }
    return open.length;
  }

  /** Worker job: removes what is left of expired bonuses, and closes expired free spins. */
  async expire(): Promise<{ bonuses: number; freeSpins: number }> {
    await this.closeOldWagering();
    const now = new Date();
    const due = await this.db
      .select({ id: bonusGrants.id })
      .from(bonusGrants)
      .where(and(eq(bonusGrants.status, 'active'), lte(bonusGrants.expiresAt, now)))
      .limit(500);
    let done = 0;
    for (const d of due) {
      await this.db.transaction(async (tx) => {
        const [g] = await tx.select().from(bonusGrants).where(eq(bonusGrants.id, d.id)).for('update');
        if (!g || g.status !== 'active' || g.expiresAt > new Date()) return;
        if (g.remainingCents > 0) {
          await this.wallet.post(tx, {
            kind: 'bonus_expired',
            reference: `bonus-expired:${g.id}`,
            description: `Bonus expired: ${g.source}`.slice(0, 200),
            legs: [
              { accountId: await this.wallet.bonusAccountId(g.userId, tx), amountCents: -g.remainingCents },
              { accountId: await this.wallet.systemAccountId('promotions', tx), amountCents: g.remainingCents },
            ],
          });
        }
        await tx.update(bonusGrants).set({ status: 'expired', remainingCents: 0, updatedAt: new Date() }).where(eq(bonusGrants.id, g.id));
        done++;
      });
    }
    const spins = await this.db
      .update(freeSpins)
      .set({ status: 'expired', updatedAt: now })
      .where(and(eq(freeSpins.status, 'available'), lte(freeSpins.expiresAt, now)))
      .returning({ id: freeSpins.id });
    return { bonuses: done, freeSpins: spins.length };
  }

  /* ---------------- player view ---------------- */

  async overview(userId: number) {
    const s = this.settings.betting;
    const [grants, spins, balance] = await Promise.all([
      this.db
        .select()
        .from(bonusGrants)
        .where(and(eq(bonusGrants.userId, userId), eq(bonusGrants.status, 'active'), gt(bonusGrants.remainingCents, 0)))
        .orderBy(asc(bonusGrants.expiresAt)),
      this.db.select().from(freeSpins).where(eq(freeSpins.userId, userId)).orderBy(desc(freeSpins.id)).limit(20),
      this.wallet.bonusBalanceCents(userId),
    ]);
    return {
      balanceCents: balance,
      bonuses: grants.map((g) => ({ id: g.id, amountCents: g.amountCents, remainingCents: g.remainingCents, source: g.source, expiresAt: g.expiresAt.toISOString() })),
      rules: {
        enabled: s.bonusBettingEnabled,
        minSelections: s.bonusMinSelections,
        maxSelections: s.bonusMaxSelections,
        minSelectionOdds: s.bonusMinSelectionOddsMilli / 1000,
        minTotalOdds: s.bonusMinTotalOddsMilli / 1000,
        maxWinCents: s.bonusMaxWinCents,
        expiryHours: s.bonusExpiryHours,
      },
      wagering: await this.wageringSummary(userId),
      freeSpins: spins.map((f) => this.spinView(f)),
      // The casino game provider is not connected yet: free spins wait until it is.
      casinoConnected: false,
    };
  }

  private spinView(f: typeof freeSpins.$inferSelect) {
    return {
      id: f.id,
      game: f.game,
      spins: f.spins,
      spinsLeft: f.spins - f.spinsUsed,
      spinValueCents: f.spinValueCents,
      maxWinCents: f.maxWinCents,
      winningsCents: f.winningsCents,
      status: f.status,
      source: f.source,
      expiresAt: f.expiresAt.toISOString(),
      createdAt: f.createdAt.toISOString(),
    };
  }

  /* ---------------- staff ---------------- */

  /**
   * Staff delete one bonus: what is left of it goes back to the promotions account and the bonus
   * is marked cancelled. Money already won with it is never touched. Safe to press twice.
   */
  async deleteGrant(id: number, adminId?: number): Promise<{ takenBackCents: number }> {
    return this.db.transaction(async (tx) => {
      const [g] = await tx.select().from(bonusGrants).where(eq(bonusGrants.id, id)).for('update');
      if (!g) throw new ConflictException({ message: 'Bonus not found', reason: 'not_found' });
      if (g.status !== 'active') throw new ConflictException({ message: 'Only active bonuses can be deleted', reason: 'not_active' });
      const left = g.remainingCents;
      if (left > 0) {
        await this.wallet.post(tx, {
          kind: 'bonus_expired',
          reference: `bonus-deleted:${g.id}`,
          description: 'Bonus deleted by staff',
          adminId,
          legs: [
            { accountId: await this.wallet.bonusAccountId(g.userId, tx), amountCents: -left },
            { accountId: await this.wallet.systemAccountId('promotions', tx), amountCents: left },
          ],
        });
      }
      await tx.update(bonusGrants).set({ status: 'cancelled', remainingCents: 0, updatedAt: new Date() }).where(eq(bonusGrants.id, g.id));
      return { takenBackCents: left };
    });
  }

  async cancelFreeSpins(id: number) {
    const [r] = await this.db.update(freeSpins).set({ status: 'cancelled', updatedAt: new Date() }).where(and(eq(freeSpins.id, id), eq(freeSpins.status, 'available'))).returning({ id: freeSpins.id });
    if (!r) throw new ConflictException({ message: 'Only unused free spins can be cancelled', reason: 'not_available' });
  }

  async listFreeSpins(page: number, pageSize: number) {
    const [rows, [total]] = await Promise.all([
      this.db
        .select({ f: freeSpins, playerName: users.fullName, playerPhone: users.phone })
        .from(freeSpins)
        .innerJoin(users, eq(users.id, freeSpins.userId))
        .orderBy(desc(freeSpins.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(freeSpins),
    ]);
    return { data: rows.map((r) => ({ ...this.spinView(r.f), userId: r.f.userId, playerName: r.playerName, playerPhone: r.playerPhone })), total: Number(total!.n), page, pageSize };
  }

  async listBonuses(page: number, pageSize: number) {
    const [rows, [total], [outstanding]] = await Promise.all([
      this.db
        .select({ g: bonusGrants, playerName: users.fullName, playerPhone: users.phone })
        .from(bonusGrants)
        .innerJoin(users, eq(users.id, bonusGrants.userId))
        .orderBy(desc(bonusGrants.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(bonusGrants),
      this.db.select({ sum: sql<number>`coalesce(sum(${bonusGrants.remainingCents}), 0)::bigint` }).from(bonusGrants).where(eq(bonusGrants.status, 'active')),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.g.id,
        userId: r.g.userId,
        playerName: r.playerName,
        playerPhone: r.playerPhone,
        amountCents: r.g.amountCents,
        remainingCents: r.g.remainingCents,
        status: r.g.status,
        source: r.g.source,
        expiresAt: r.g.expiresAt.toISOString(),
        createdAt: r.g.createdAt.toISOString(),
        wageringRequiredCents: r.g.wageringRequiredCents,
        wageredCents: r.g.wageredCents,
      })),
      total: Number(total!.n),
      outstandingCents: Number(outstanding!.sum),
      page,
      pageSize,
    };
  }

  /** For tests and monitoring: each bonus account equals its active grants. */
  async consistent(db: Database = this.db): Promise<boolean> {
    const rows = await db.execute<{ bad: string }>(sql`
      select count(*) as bad from (
        select w.user_id, w.balance_cents,
          coalesce((select sum(g.remaining_cents) from bonus_grants g where g.user_id = w.user_id and g.status = 'active'), 0) as grants
        from wallet_accounts w where w.kind = 'player_bonus'
      ) x where x.balance_cents <> x.grants`);
    return Number(rows[0]?.bad ?? 0) === 0;
  }
}

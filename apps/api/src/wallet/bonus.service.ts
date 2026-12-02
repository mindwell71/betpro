import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, asc, bonusGrants, count, desc, eq, freeSpins, gt, lte, sql, users, type Database, type DbHandle } from '@betpro/db';
import { formatUsd } from '@betpro/shared';
import { DB } from '../db/db.module';
import { SettingsService } from '../settings/settings.module';
import { NotificationsService } from '../notifications/notifications.service';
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
@Injectable()
export class BonusService {
  private readonly logger = new Logger('Bonus');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** Puts bonus money in a player's bonus account (inside the caller's transaction). False if this reference was already given. */
  async credit(tx: Tx, g: { userId: number; amountCents: number; source: string; reference: string; adminId?: number; expiresAt?: Date }): Promise<boolean> {
    if (!Number.isSafeInteger(g.amountCents) || g.amountCents <= 0) throw new BadRequestException('Bonus amount must be positive');
    const expiresAt = g.expiresAt ?? new Date(Date.now() + this.settings.betting.bonusExpiryDays * DAY);
    const [row] = await tx
      .insert(bonusGrants)
      .values({ userId: g.userId, amountCents: g.amountCents, remainingCents: g.amountCents, expiresAt, source: g.source.slice(0, 120), reference: g.reference.slice(0, 100), createdByAdminId: g.adminId ?? null })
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

  /**
   * Takes a bonus ticket's stake from the bonus account, spending the soonest-expiring bonus first.
   * Returns when the spent money would have expired (for a refund if the ticket is void).
   */
  async spend(tx: Tx, userId: number, amountCents: number, ticketId: number): Promise<Date> {
    const now = new Date();
    const grants = await tx
      .select()
      .from(bonusGrants)
      .where(and(eq(bonusGrants.userId, userId), eq(bonusGrants.status, 'active'), gt(bonusGrants.expiresAt, now), gt(bonusGrants.remainingCents, 0)))
      .orderBy(asc(bonusGrants.expiresAt), asc(bonusGrants.id))
      .for('update');
    const available = grants.reduce((s, g) => s + g.remainingCents, 0);
    if (available < amountCents) throw new BadRequestException({ message: `Your bonus balance is ${formatUsd(available)}. Lower your stake.`, reason: 'insufficient_bonus' });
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

  /** Worker job: removes what is left of expired bonuses, and closes expired free spins. */
  async expire(): Promise<{ bonuses: number; freeSpins: number }> {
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
        minSelectionOdds: s.bonusMinSelectionOddsMilli / 1000,
        minTotalOdds: s.bonusMinTotalOddsMilli / 1000,
        maxWinCents: s.bonusMaxWinCents,
        expiryDays: s.bonusExpiryDays,
      },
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

  private async playerByPhoneOrId(userId: number) {
    const [u] = await this.db.select({ id: users.id, status: users.status }).from(users).where(eq(users.id, userId));
    if (!u) throw new NotFoundException({ message: 'Player not found', reason: 'no_player' });
    if (u.status !== 'active') throw new BadRequestException({ message: 'Only active, verified players can receive bonuses', reason: 'player_not_active' });
    return u;
  }

  /** Staff give bonus money to a player's bonus account. */
  async giveBonus(adminId: number, v: { userId: number; amountCents: number; expiryDays?: number; note: string; requestId: string }) {
    await this.playerByPhoneOrId(v.userId);
    const expiresAt = new Date(Date.now() + (v.expiryDays ?? this.settings.betting.bonusExpiryDays) * DAY);
    const given = await this.db.transaction((tx) =>
      this.credit(tx, { userId: v.userId, amountCents: v.amountCents, source: `Given by staff: ${v.note}`, reference: `admin-bonus:${v.requestId}`, adminId, expiresAt }),
    );
    if (given) await this.notifications.notifyUser(v.userId, 'bonus', 'You received a bonus', `${formatUsd(v.amountCents)} has been added to your bonus account. Use it on a bonus ticket.`, '/bonuses');
    return { given, bonusBalanceCents: await this.wallet.bonusBalanceCents(v.userId) };
  }

  /** Staff give free spins (e.g. for Aviator) within the free-spin rules. */
  async giveFreeSpins(adminId: number, v: { userId: number; spins: number; spinValueCents?: number; expiryDays?: number; note: string; requestId: string; game?: string }) {
    const s = this.settings.betting;
    if (!s.freeSpinsEnabled) throw new BadRequestException({ message: 'Free spins are switched off in Betting settings', reason: 'free_spins_disabled' });
    if (v.spins < 1 || v.spins > s.freeSpinMaxSpins) throw new BadRequestException({ message: `Give between 1 and ${s.freeSpinMaxSpins} spins at a time`, reason: 'too_many_spins' });
    await this.playerByPhoneOrId(v.userId);
    const [existing] = await this.db.select().from(freeSpins).where(eq(freeSpins.requestId, v.requestId));
    if (existing) return this.spinView(existing);
    const [row] = await this.db
      .insert(freeSpins)
      .values({
        userId: v.userId,
        game: v.game ?? 'aviator',
        spins: v.spins,
        spinValueCents: v.spinValueCents ?? s.freeSpinValueCents,
        maxWinCents: s.freeSpinMaxWinCents,
        expiresAt: new Date(Date.now() + (v.expiryDays ?? s.freeSpinExpiryDays) * DAY),
        source: `Given by staff: ${v.note}`.slice(0, 120),
        requestId: v.requestId,
        createdByAdminId: adminId,
      })
      .returning();
    await this.notifications.notifyUser(v.userId, 'free_spins', `You received ${v.spins} Aviator free spins`, `Each spin is worth ${formatUsd(row!.spinValueCents)}. See them in My bonuses.`, '/bonuses');
    return this.spinView(row!);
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

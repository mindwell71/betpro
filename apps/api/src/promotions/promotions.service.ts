import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  freeBets,
  lt,
  promotionGrants,
  promotions,
  sql,
  users,
  type DbHandle,
} from '@betpro/db';
import {
  bigFridayReward,
  cashbackAmount,
  depositBonus,
  describePromotion,
  lastCompletedDay,
  lastCompletedFriday,
  lastCompletedWeek,
  PROMOTION_RULES,
  type BigFridayRules,
  type CashbackRules,
  type DepositRules,
  type PromotionType,
  formatUsd,
} from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { NotificationsService } from '../notifications/notifications.service';
import { BonusService } from '../wallet/bonus.service';
import { SettingsService } from '../settings/settings.module';
import { WalletService, type Tx } from '../wallet/wallet.service';

interface RewardSpec {
  reward: 'cash' | 'free_bet';
  freeBetMinOddsMilli: number;
  freeBetExpiryDays: number;
}

export interface GrantInput {
  promotionId: number | null;
  userId: number;
  /** Unique per reward; a second grant with the same reference does nothing. */
  reference: string;
  amountCents: number;
  baseAmountCents: number;
  spec: RewardSpec;
  source: string;
  note?: string;
  adminId?: number;
  /** Cash bonus that must be wagered this much before it can be withdrawn (deposit bonuses). */
  wageringRequiredCents?: number;
}

const TYPE_LABEL: Record<PromotionType, string> = { deposit: 'Deposit bonus', cashback: 'Cashback', big_friday: 'Big Friday' };

/**
 * Promotions (deposit bonus, cashback, Big Friday) and free bets. Every reward goes through
 * `grant()`, which records it in promotion_grants with a unique reference and pays it (cash into
 * the wallet via the ledger, or a new free bet) in the same database transaction.
 */
@Injectable()
export class PromotionsService {
  private readonly logger = new Logger('Promotions');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(BonusService) private readonly bonus: BonusService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /* ---------------- granting ---------------- */

  async grant(g: GrantInput): Promise<{ granted: boolean; freeBetId?: number }> {
    if (!Number.isSafeInteger(g.amountCents) || g.amountCents <= 0) return { granted: false };
    const r = await this.grantTx(g);
    if (r.granted) {
      const amount = formatUsd(g.amountCents);
      if (g.spec.reward === 'cash') await this.notifications.notifyUser(g.userId, 'bonus', 'You received a bonus', `${amount} has been added to your bonus account. ${g.source}`.slice(0, 500), '/bonuses');
      else await this.notifications.notifyUser(g.userId, 'free_bet', `You received a ${amount} free bet`, `Use it from your bet slip. ${g.source}`.slice(0, 500), '/promotions');
    }
    return r;
  }

  private grantTx(g: GrantInput): Promise<{ granted: boolean; freeBetId?: number }> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(promotionGrants)
        .values({
          promotionId: g.promotionId,
          userId: g.userId,
          reference: g.reference,
          rewardType: g.spec.reward,
          amountCents: g.amountCents,
          baseAmountCents: g.baseAmountCents,
          note: g.note ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: promotionGrants.id });
      if (!row) return { granted: false }; // already rewarded

      if (g.spec.reward === 'cash') {
        // Cash bonuses go to the player's bonus account (used on bonus tickets), not the main balance.
        await this.bonus.credit(tx, { userId: g.userId, amountCents: g.amountCents, source: g.source, reference: `promo:${g.reference}`, adminId: g.adminId, wageringRequiredCents: g.wageringRequiredCents });
        return { granted: true };
      }
      const freeBetId = await this.createFreeBet(tx, g.userId, g.amountCents, g.spec.freeBetMinOddsMilli, g.spec.freeBetExpiryDays, g.source, g.adminId);
      await tx.update(promotionGrants).set({ freeBetId }).where(eq(promotionGrants.id, row.id));
      return { granted: true, freeBetId };
    });
  }

  private async createFreeBet(tx: Tx, userId: number, amountCents: number, minOddsMilli: number, expiryDays: number, source: string, adminId?: number) {
    const [fb] = await tx
      .insert(freeBets)
      .values({ userId, amountCents, minOddsMilli, expiresAt: new Date(Date.now() + expiryDays * 86_400_000), source: source.slice(0, 120), createdByAdminId: adminId ?? null })
      .returning({ id: freeBets.id });
    return fb!.id;
  }

  /* ---------------- promotions CRUD ---------------- */

  parseRules(type: PromotionType, rules: unknown) {
    const r = PROMOTION_RULES[type].safeParse(rules);
    if (!r.success) {
      throw new BadRequestException({ message: 'Invalid promotion settings', issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    if (type === 'big_friday' && 'mode' in r.data) {
      const bf = r.data as BigFridayRules;
      if (bf.mode === 'fixed' && bf.amountCents <= 0) throw new BadRequestException({ message: 'Set the reward amount', reason: 'invalid_rules' });
      if (bf.mode === 'percent' && bf.percentBp <= 0) throw new BadRequestException({ message: 'Set the reward percentage', reason: 'invalid_rules' });
    }
    return r.data;
  }

  async create(input: { type: PromotionType; name: string; description?: string; rules: unknown; active: boolean; startsAt?: Date | null; endsAt?: Date | null }, adminId: number) {
    const rules = this.parseRules(input.type, input.rules);
    const [row] = await this.db
      .insert(promotions)
      .values({ type: input.type, name: input.name, description: input.description ?? null, rules, active: input.active, startsAt: input.startsAt ?? null, endsAt: input.endsAt ?? null, createdByAdminId: adminId })
      .returning();
    return row!;
  }

  async update(id: number, patch: { name?: string; description?: string | null; rules?: unknown; active?: boolean; startsAt?: Date | null; endsAt?: Date | null }) {
    const [current] = await this.db.select().from(promotions).where(eq(promotions.id, id));
    if (!current) throw new NotFoundException('Promotion not found');
    const set = { ...patch, ...(patch.rules !== undefined ? { rules: this.parseRules(current.type, patch.rules) } : {}) };
    const [row] = await this.db.update(promotions).set(set).where(eq(promotions.id, id)).returning();
    return row!;
  }

  async list() {
    const rows = await this.db
      .select({
        id: promotions.id,
        type: promotions.type,
        name: promotions.name,
        description: promotions.description,
        active: promotions.active,
        rules: promotions.rules,
        startsAt: promotions.startsAt,
        endsAt: promotions.endsAt,
        createdAt: promotions.createdAt,
        grants: sql<number>`(select count(*)::int from promotion_grants g where g.promotion_id = "promotions"."id")`,
        grantedCents: sql<number>`(select coalesce(sum(g.amount_cents), 0)::bigint from promotion_grants g where g.promotion_id = "promotions"."id")`,
      })
      .from(promotions)
      .orderBy(desc(promotions.id));
    return rows.map((r) => ({
      ...r,
      grantedCents: Number(r.grantedCents),
      summary: describePromotion(r.type, r.rules),
      startsAt: r.startsAt?.toISOString() ?? null,
      endsAt: r.endsAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** Active promotions for the public Promotions page. */
  async publicList() {
    const now = new Date();
    const rows = await this.db.select().from(promotions).where(eq(promotions.active, true)).orderBy(promotions.id);
    return rows
      .filter((p) => (!p.startsAt || p.startsAt <= now) && (!p.endsAt || p.endsAt > now))
      .map((p) => ({ id: p.id, type: p.type, typeLabel: TYPE_LABEL[p.type], name: p.name, description: p.description, summary: describePromotion(p.type, p.rules), endsAt: p.endsAt?.toISOString() ?? null }));
  }

  async grants(promotionId: number | null, page: number, pageSize: number) {
    const where = promotionId === null ? undefined : eq(promotionGrants.promotionId, promotionId);
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          id: promotionGrants.id,
          promotionId: promotionGrants.promotionId,
          promotionName: promotions.name,
          userId: promotionGrants.userId,
          playerName: users.fullName,
          phone: users.phone,
          rewardType: promotionGrants.rewardType,
          amountCents: promotionGrants.amountCents,
          baseAmountCents: promotionGrants.baseAmountCents,
          reference: promotionGrants.reference,
          note: promotionGrants.note,
          createdAt: promotionGrants.createdAt,
        })
        .from(promotionGrants)
        .leftJoin(promotions, eq(promotions.id, promotionGrants.promotionId))
        .innerJoin(users, eq(users.id, promotionGrants.userId))
        .where(where)
        .orderBy(desc(promotionGrants.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(promotionGrants).where(where),
    ]);
    return { data: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })), total: Number(total!.n), page, pageSize };
  }

  private inWindow(p: { startsAt: Date | null; endsAt: Date | null }, at: Date) {
    return (!p.startsAt || p.startsAt <= at) && (!p.endsAt || p.endsAt > at);
  }

  private async activeOf(type: PromotionType) {
    return this.db.select().from(promotions).where(and(eq(promotions.active, true), eq(promotions.type, type)));
  }

  /* ---------------- deposit bonus ---------------- */

  /** Called when a deposit is credited. Each active deposit promotion rewards it at most once. */
  async onDeposit(e: { userId: number; depositRef: string; amountCents: number; isFirstDeposit: boolean }) {
    const now = new Date();
    let granted = 0;
    for (const p of await this.activeOf('deposit')) {
      if (!this.inWindow(p, now)) continue;
      const r = p.rules as DepositRules;
      const amount = depositBonus(r, e.amountCents, e.isFirstDeposit);
      if (amount <= 0) continue;
      const res = await this.grant({
        promotionId: p.id,
        userId: e.userId,
        reference: `deposit:${p.id}:${e.depositRef}`,
        amountCents: amount,
        baseAmountCents: e.amountCents,
        spec: r,
        source: `${p.name} (deposit bonus)`,
        // 100% deposit bonus rules: wager N times the bonus before it (and its winnings) can be withdrawn.
        wageringRequiredCents: r.reward === 'cash' ? amount * this.settings.betting.depositBonusWagering : 0,
      });
      if (res.granted) granted++;
    }
    return granted;
  }

  /* ---------------- cashback & Big Friday (run by the worker) ---------------- */

  /** Net losses per player on settled cash tickets placed in [from, to). Free bets and bonus tickets don't count. */
  private async netLosses(from: Date, to: Date) {
    const rows = await this.db.execute<{ user_id: number; net_loss: string }>(sql`
      select user_id, sum(stake_cents - coalesce(payout_cents, 0)) as net_loss
      from tickets
      where free_bet_id is null and not bonus_stake and status in ('won', 'lost', 'cashed_out')
        and placed_at >= ${from.toISOString()} and placed_at < ${to.toISOString()}
      group by user_id
      having sum(stake_cents - coalesce(payout_cents, 0)) > 0`);
    return rows.map((r) => ({ userId: Number(r.user_id), netLossCents: Number(r.net_loss) }));
  }

  /** Cash stakes per player placed in [from, to), excluding voided tickets, free bets and bonus tickets. */
  private async stakes(from: Date, to: Date) {
    const rows = await this.db.execute<{ user_id: number; stake: string }>(sql`
      select user_id, sum(stake_cents) as stake from tickets
      where free_bet_id is null and not bonus_stake and status <> 'void'
        and placed_at >= ${from.toISOString()} and placed_at < ${to.toISOString()}
      group by user_id`);
    return rows.map((r) => ({ userId: Number(r.user_id), stakeCents: Number(r.stake) }));
  }

  /**
   * Pays cashback for the last completed day/week and Big Friday for the last completed Friday,
   * for every active promotion whose window covered that period. Idempotent: safe to run often.
   */
  async runScheduled(now: Date = new Date()) {
    const tz = this.config.REPORTS_TIMEZONE;
    let cashback = 0;
    let bigFriday = 0;
    for (const p of await this.activeOf('cashback')) {
      const r = p.rules as CashbackRules;
      const period = r.period === 'daily' ? lastCompletedDay(tz, now) : lastCompletedWeek(tz, now);
      if (!this.inWindow(p, new Date(period.to.getTime() - 1))) continue;
      for (const { userId, netLossCents } of await this.netLosses(period.from, period.to)) {
        const amount = cashbackAmount(r, netLossCents);
        if (amount <= 0) continue;
        const res = await this.grant({
          promotionId: p.id,
          userId,
          reference: `cashback:${p.id}:${period.key}:${userId}`,
          amountCents: amount,
          baseAmountCents: netLossCents,
          spec: r,
          source: `${p.name} (cashback ${period.key})`,
        });
        if (res.granted) cashback++;
      }
    }
    for (const p of await this.activeOf('big_friday')) {
      const r = p.rules as BigFridayRules;
      const friday = lastCompletedFriday(tz, now);
      if (!this.inWindow(p, new Date(friday.to.getTime() - 1))) continue;
      for (const { userId, stakeCents } of await this.stakes(friday.from, friday.to)) {
        const amount = bigFridayReward(r, stakeCents);
        if (amount <= 0) continue;
        const res = await this.grant({
          promotionId: p.id,
          userId,
          reference: `bigfriday:${p.id}:${friday.key}:${userId}`,
          amountCents: amount,
          baseAmountCents: stakeCents,
          spec: r,
          source: `${p.name} (Friday ${friday.key})`,
        });
        if (res.granted) bigFriday++;
      }
    }
    const expired = await this.db
      .update(freeBets)
      .set({ status: 'expired' })
      .where(and(eq(freeBets.status, 'available'), lt(freeBets.expiresAt, now)))
      .returning({ id: freeBets.id });
    if (cashback || bigFriday || expired.length) this.logger.log(`cashback ${cashback}, Big Friday ${bigFriday}, free bets expired ${expired.length}`);
    return { cashback, bigFriday, expiredFreeBets: expired.length };
  }

  /* ---------------- free bets ---------------- */

  /** Staff give a player a free bet (recorded like any promotion reward). */
  async grantFreeBet(input: { userId: number; amountCents: number; minOddsMilli: number; expiryDays: number; note: string; requestId: string }, adminId: number) {
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, input.userId));
    if (!u) throw new NotFoundException('Player not found');
    if (u.status !== 'active') throw new BadRequestException({ message: 'Only active, verified players can receive free bets', reason: 'player_not_active' });
    return this.grant({
      promotionId: null,
      userId: input.userId,
      reference: `manual:${input.requestId}`,
      amountCents: input.amountCents,
      baseAmountCents: input.amountCents,
      spec: { reward: 'free_bet', freeBetMinOddsMilli: input.minOddsMilli, freeBetExpiryDays: input.expiryDays },
      source: `Free bet from BetProStar: ${input.note}`,
      note: input.note,
      adminId,
    });
  }

  async availableFreeBets(userId: number) {
    const rows = await this.db
      .select()
      .from(freeBets)
      .where(and(eq(freeBets.userId, userId), eq(freeBets.status, 'available'), sql`${freeBets.expiresAt} > now()`))
      .orderBy(freeBets.expiresAt);
    return rows.map((f) => ({ id: f.id, amountCents: f.amountCents, minOdds: f.minOddsMilli / 1000, expiresAt: f.expiresAt.toISOString(), source: f.source }));
  }

  async listFreeBets(filter: { status?: 'available' | 'used' | 'expired' | 'cancelled'; userId?: number }, page: number, pageSize: number) {
    const where = and(filter.status ? eq(freeBets.status, filter.status) : undefined, filter.userId ? eq(freeBets.userId, filter.userId) : undefined);
    const [rows, [total], totals] = await Promise.all([
      this.db
        .select({
          id: freeBets.id,
          userId: freeBets.userId,
          playerName: users.fullName,
          phone: users.phone,
          amountCents: freeBets.amountCents,
          minOddsMilli: freeBets.minOddsMilli,
          expiresAt: freeBets.expiresAt,
          status: freeBets.status,
          source: freeBets.source,
          usedTicketId: freeBets.usedTicketId,
          createdAt: freeBets.createdAt,
        })
        .from(freeBets)
        .innerJoin(users, eq(users.id, freeBets.userId))
        .where(where)
        .orderBy(desc(freeBets.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(freeBets).where(where),
      this.db.select({ status: freeBets.status, n: count(), cents: sql<number>`coalesce(sum(${freeBets.amountCents}), 0)::bigint` }).from(freeBets).groupBy(freeBets.status),
    ]);
    return {
      data: rows.map((r) => ({ ...r, minOdds: r.minOddsMilli / 1000, expiresAt: r.expiresAt.toISOString(), createdAt: r.createdAt.toISOString() })),
      total: Number(total!.n),
      page,
      pageSize,
      summary: Object.fromEntries(totals.map((t) => [t.status, { count: Number(t.n), amountCents: Number(t.cents) }])),
    };
  }

  async cancelFreeBet(id: number) {
    const rows = await this.db.update(freeBets).set({ status: 'cancelled' }).where(and(eq(freeBets.id, id), eq(freeBets.status, 'available'))).returning({ id: freeBets.id });
    if (rows.length === 0) throw new ConflictException({ message: 'Only unused free bets can be cancelled', reason: 'not_available' });
  }

  /** Promotion stats for the admin dashboard. */
  async stats(from: Date | null) {
    const [row] = await this.db
      .select({
        grants: sql<number>`count(*)::int`,
        cashCents: sql<number>`coalesce(sum(${promotionGrants.amountCents}) filter (where ${promotionGrants.rewardType} = 'cash'), 0)::bigint`,
        freeBetCents: sql<number>`coalesce(sum(${promotionGrants.amountCents}) filter (where ${promotionGrants.rewardType} = 'free_bet'), 0)::bigint`,
      })
      .from(promotionGrants)
      .where(from ? sql`${promotionGrants.createdAt} >= ${from.toISOString()}` : undefined);
    return { grants: Number(row!.grants), cashCents: Number(row!.cashCents), freeBetCents: Number(row!.freeBetCents) };
  }

  /** Used by tests and admin checks. */
  async freeBetById(id: number) {
    const [f] = await this.db.select().from(freeBets).where(eq(freeBets.id, id));
    return f ?? null;
  }
}

import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  and,
  bonusGrants,
  count,
  desc,
  eq,
  freeBets,
  freeSpins,
  inArray,
  isNull,
  like,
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
  depositFreeBets,
  depositLevelsProblem,
  type DepositLevel,
  depositFrequency,
  currentPeriodKey,
  describePromotion,
  promotionLevels,
  lastCompletedDay,
  lastCompletedFriday,
  lastCompletedWeek,
  PROMOTION_RULES,
  type BigFridayRules,
  type CashbackRules,
  type DepositRules,
  type OfferRules,
  offerTargetText,
  type PromotionType,
  formatUsd,
  describeAudience,
  type Audience,
} from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { NotificationsService } from '../notifications/notifications.service';
import { BonusService } from '../wallet/bonus.service';
import { SettingsService } from '../settings/settings.module';
import { WalletService, type Tx } from '../wallet/wallet.service';
import { audienceSql } from './audience';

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
  /** Fixed end date for the reward (claimable offers: the admin's "use by" time). */
  expiresAt?: Date;
  /** Network address of the claim, for the anti-fraud check. */
  ip?: string;
  /** At most this many players can get this promotion in total (promo codes with a limit). */
  limit?: number;
  /** Free-bet rewards: split into this many free-bet tickets of amountCents ÷ count each (default 1). */
  freeBetCount?: number;
}

export interface FraudChecks {
  assertNotFrozen(userId: number): Promise<void>;
  checkPromoClaim(userId: number, promotionId: number, ip: string): Promise<boolean>;
}

const TYPE_LABEL: Record<PromotionType, string> = { deposit: 'Deposit bonus', cashback: 'Cashback', big_friday: 'Big Friday', offer: 'Offer' };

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

  async grant(g: GrantInput): Promise<{ granted: boolean; freeBetId?: number; full?: boolean }> {
    if (!Number.isSafeInteger(g.amountCents) || g.amountCents <= 0) return { granted: false };
    const r = await this.grantTx(g);
    if (r.granted) {
      const amount = formatUsd(g.amountCents);
      if (g.spec.reward === 'cash') await this.notifications.notifyUser(g.userId, 'bonus', 'You received a bonus', `${amount} has been added to your bonus account. ${g.source}`.slice(0, 500), '/bonuses');
      else if ((g.freeBetCount ?? 1) > 1)
        await this.notifications.notifyUser(
          g.userId,
          'free_bet',
          `You received ${g.freeBetCount} free bets of ${formatUsd(Math.floor(g.amountCents / g.freeBetCount!))}`,
          `Choose a free bet on your bet slip; the stake is set for you. ${g.source}`.slice(0, 500),
          '/promotions',
        );
      else await this.notifications.notifyUser(g.userId, 'free_bet', `You received a ${amount} free bet`, `Use it from your bet slip. ${g.source}`.slice(0, 500), '/promotions');
    }
    return r;
  }

  private grantTx(g: GrantInput): Promise<{ granted: boolean; freeBetId?: number; full?: boolean }> {
    return this.db.transaction(async (tx) => {
      if (g.limit && g.promotionId !== null) {
        // One claim at a time for a limited promotion, so the limit is never passed.
        await tx.execute(sql`select id from promotions where id = ${g.promotionId} for update`);
        const [n] = await tx.select({ n: count() }).from(promotionGrants).where(eq(promotionGrants.promotionId, g.promotionId));
        if (Number(n!.n) >= g.limit) return { granted: false, full: true };
      }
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
          ip: g.ip?.slice(0, 64) ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: promotionGrants.id });
      if (!row) return { granted: false }; // already rewarded

      if (g.spec.reward === 'cash') {
        // Cash bonuses go to the player's bonus account (used on bonus tickets), not the main balance.
        await this.bonus.credit(tx, { userId: g.userId, amountCents: g.amountCents, source: g.source, reference: `promo:${g.reference}`, adminId: g.adminId, wageringRequiredCents: g.wageringRequiredCents, expiresAt: g.expiresAt });
        return { granted: true };
      }
      const n = Math.max(1, g.freeBetCount ?? 1);
      const each = Math.floor(g.amountCents / n);
      let freeBetId = 0;
      for (let i = 0; i < n; i++) {
        const id = await this.createFreeBet(tx, g.userId, each, g.spec.freeBetMinOddsMilli, g.spec.freeBetExpiryDays, g.source, g.adminId, g.expiresAt);
        if (i === 0) freeBetId = id;
      }
      await tx.update(promotionGrants).set({ freeBetId }).where(eq(promotionGrants.id, row.id));
      return { granted: true, freeBetId };
    });
  }

  private async createFreeBet(tx: Tx, userId: number, amountCents: number, minOddsMilli: number, expiryDays: number, source: string, adminId?: number, expiresAt?: Date) {
    const [fb] = await tx
      .insert(freeBets)
      .values({ userId, amountCents, minOddsMilli, expiresAt: expiresAt ?? new Date(Date.now() + expiryDays * 86_400_000), source: source.slice(0, 120), createdByAdminId: adminId ?? null })
      .returning({ id: freeBets.id });
    return fb!.id;
  }

  /** Bet-through for a cash reward: the promotion's own setting, else `fallback` (× the bonus). */
  private wageringFor(r: { reward: 'cash' | 'free_bet'; wagering?: number }, amountCents: number, fallback = 0) {
    if (r.reward !== 'cash') return 0;
    return Math.round(amountCents * (r.wagering ?? fallback));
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
    if (type === 'deposit' && 'levels' in r.data && r.data.levels?.length) {
      const problem = depositLevelsProblem(r.data.levels as DepositLevel[], (r.data as DepositRules).reward);
      if (problem) throw new BadRequestException({ message: problem, reason: 'invalid_rules' });
    }
    return r.data;
  }

  /** A promo code may belong to one promotion only. */
  private async assertCodeFree(rules: unknown, exceptId?: number) {
    const code = (rules as { code?: string }).code;
    if (!code) return;
    const [other] = await this.db
      .select({ id: promotions.id })
      .from(promotions)
      .where(and(sql`${promotions.rules}->>'code' = ${code}`, exceptId ? sql`${promotions.id} <> ${exceptId}` : undefined));
    if (other) throw new ConflictException({ message: `The promo code ${code} is already used by another promotion`, reason: 'code_taken' });
  }

  async create(input: { type: PromotionType; name: string; description?: string; rules: unknown; active: boolean; startsAt?: Date | null; endsAt?: Date | null }, adminId: number) {
    const rules = this.parseRules(input.type, input.rules);
    await this.assertCodeFree(rules);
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
    if (set.rules) await this.assertCodeFree(set.rules, id);
    const [row] = await this.db.update(promotions).set(set).where(eq(promotions.id, id)).returning();
    return row!;
  }

  /**
   * Delete a promotion. It stops at once and disappears from the site and the admin list. Rewards
   * already given stay with players (use "Take back unused" first to remove them); the history of
   * who got what is kept, just no longer linked to the deleted promotion.
   */
  async remove(id: number) {
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select({ id: promotions.id, name: promotions.name, type: promotions.type }).from(promotions).where(eq(promotions.id, id)).for('update');
      if (!p) throw new NotFoundException('Promotion not found');
      await tx
        .update(promotionGrants)
        .set({ promotionId: null, note: sql`left(coalesce(${promotionGrants.note} || ' · ', '') || ${`Promotion deleted: ${p.name}`}, 200)` })
        .where(eq(promotionGrants.promotionId, id));
      await tx.delete(promotions).where(eq(promotions.id, id));
      this.givingAll.delete(id);
      return p;
    });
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
      forWho: describeAudience((r.rules as { audience?: Audience }).audience),
      code: (r.rules as { code?: string }).code ?? null,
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
      .filter((p) => p.type !== 'offer' || new Date((p.rules as OfferRules).useBy) > now)
      // Promo codes are shared by staff (posters, SMS, social media), not listed.
      .filter((p) => !(p.rules as { code?: string }).code)
      .map((p) => ({ id: p.id, type: p.type, typeLabel: TYPE_LABEL[p.type], name: p.name, description: p.description, summary: describePromotion(p.type, p.rules), levels: promotionLevels(p.type, p.rules), terms: (p.rules as { terms?: string }).terms ?? null, endsAt: p.endsAt?.toISOString() ?? null }));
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

  /* ---------------- who can get it ---------------- */

  /** Whether the player meets every "who can get it" condition (none = all customers). */
  async matchesAudience(userId: number, audience: Audience | undefined): Promise<boolean> {
    if (!audience || audience.length === 0) return true;
    const [row] = await this.db.execute<{ ok: boolean }>(sql`select exists (select 1 from users where "users"."id" = ${userId} and ${audienceSql(audience)}) as ok`);
    return Boolean(row?.ok);
  }

  /** The players among `userIds` who meet the conditions. */
  private async filterAudience<T extends { userId: number }>(rows: T[], audience: Audience | undefined): Promise<T[]> {
    if (!audience || audience.length === 0 || rows.length === 0) return rows;
    const ok = await this.db.execute<{ id: number }>(
      sql`select "users"."id" as id from users where "users"."id" in (${sql.join(
        rows.map((x) => sql`${x.userId}`),
        sql`, `,
      )}) and ${audienceSql(audience)}`,
    );
    const ids = new Set(ok.map((x) => Number(x.id)));
    return rows.filter((x) => ids.has(x.userId));
  }

  /** How many players meet the conditions right now (shown to staff before giving a reward). */
  async audienceSize(audience: Audience | undefined) {
    const [row] = await this.db.execute<{ n: string }>(sql`select count(*) as n from users where "users"."status" = 'active' and "users"."frozen_at" is null and ${audienceSql(audience)}`);
    return Number(row?.n ?? 0);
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
      // Free-bet levels: N free-bet tickets of a fixed amount each.
      const fbLevel = depositFreeBets(r, e.amountCents, e.isFirstDeposit);
      if (!(await this.matchesAudience(e.userId, r.audience))) continue;
      // "How often": the reference is per deposit, per player, or per player and day/week, so a second bonus in the same period is never given.
      const f = depositFrequency(r);
      const tz = this.config.REPORTS_TIMEZONE;
      const reference =
        f === 'once' || f === 'first'
          ? `deposit:${p.id}:once:${e.userId}`
          : f === 'daily'
            ? `deposit:${p.id}:day:${currentPeriodKey(tz, 'day', now)}:${e.userId}`
            : f === 'weekly'
              ? `deposit:${p.id}:week:${currentPeriodKey(tz, 'week', now)}:${e.userId}`
              : `deposit:${p.id}:${e.depositRef}`;
      const res = await this.grant({
        promotionId: p.id,
        userId: e.userId,
        reference,
        amountCents: amount,
        baseAmountCents: e.amountCents,
        spec: r,
        source: `${p.name} (deposit bonus)`,
        freeBetCount: fbLevel?.count,
        // Bet N times the bonus before it (and its winnings) can be withdrawn: the promotion's own "bet through", else the default in settings.
        wageringRequiredCents: this.wageringFor(r, amount, this.settings.betting.depositBonusWagering),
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
      for (const { userId, netLossCents } of await this.filterAudience(await this.netLosses(period.from, period.to), r.audience)) {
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
          wageringRequiredCents: this.wageringFor(r, amount),
        });
        if (res.granted) cashback++;
      }
    }
    for (const p of await this.activeOf('big_friday')) {
      const r = p.rules as BigFridayRules;
      const friday = lastCompletedFriday(tz, now);
      if (!this.inWindow(p, new Date(friday.to.getTime() - 1))) continue;
      for (const { userId, stakeCents } of await this.filterAudience(await this.stakes(friday.from, friday.to), r.audience)) {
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
          wageringRequiredCents: this.wageringFor(r, amount),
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

  /* ---------------- claimable offers ---------------- */

  private offerRef(promotionId: number, userId: number) {
    return `offer:${promotionId}:${userId}`;
  }

  /** What the player has done towards the offer's target since the offer started. */
  async offerProgress(userId: number, p: { startsAt: Date | null; createdAt: Date; rules: unknown }): Promise<number> {
    const r = p.rules as OfferRules;
    const from = (p.startsAt ?? p.createdAt).toISOString();
    if (r.target === 'none') return 0;
    if (r.target === 'stakes' || r.target === 'tickets') {
      const [row] = await this.db.execute<{ stake: string; n: string }>(sql`
        select coalesce(sum(stake_cents), 0) as stake, count(*) as n from tickets
        where user_id = ${userId} and free_bet_id is null and not bonus_stake and status <> 'void' and placed_at >= ${from}`);
      return r.target === 'stakes' ? Number(row?.stake ?? 0) : Number(row?.n ?? 0);
    }
    const [row] = await this.db.execute<{ total: string }>(sql`
      select coalesce(sum(e.amount_cents), 0) as total
      from ledger_transactions t
      join ledger_entries e on e.transaction_id = t.id
      join wallet_accounts a on a.id = e.account_id
      where t.kind = 'deposit' and a.user_id = ${userId} and a.kind = 'player' and e.amount_cents > 0 and t.created_at >= ${from}`);
    return Number(row?.total ?? 0);
  }

  private offerView(p: typeof promotions.$inferSelect, progress: number, claimed: boolean, now: Date) {
    const r = p.rules as OfferRules;
    const started = !p.startsAt || p.startsAt <= now;
    const open = started && (!p.endsAt || p.endsAt > now) && new Date(r.useBy) > now;
    const reached = r.target === 'none' || progress >= r.targetValue;
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      summary: describePromotion('offer', r),
      terms: r.terms ?? null,
      reward: r.reward,
      amountCents: r.amountCents,
      target: r.target,
      targetValue: r.targetValue,
      targetText: offerTargetText(r),
      progress,
      reached,
      claimed,
      canClaim: open && reached && !claimed,
      startsAt: p.startsAt?.toISOString() ?? null,
      endsAt: p.endsAt?.toISOString() ?? null,
      useBy: r.useBy,
      code: r.code ?? null,
      forWho: describeAudience(r.audience),
    };
  }

  /**
   * Offers the player can see right now (started, not ended), with their progress: only those
   * meant for them, and promo-code offers only once they have used the code.
   */
  async playerOffers(userId: number) {
    const now = new Date();
    const rows = (await this.activeOf('offer')).filter((p) => this.inWindow(p, now)).sort((a, b) => a.id - b.id);
    if (rows.length === 0) return [];
    const claimed = await this.db
      .select({ promotionId: promotionGrants.promotionId })
      .from(promotionGrants)
      .where(and(eq(promotionGrants.userId, userId), inArray(promotionGrants.promotionId, rows.map((r) => r.id))));
    const done = new Set(claimed.map((c) => c.promotionId));
    const out = [];
    for (const p of rows) {
      const r = p.rules as OfferRules;
      if (!done.has(p.id) && (r.code || !(await this.matchesAudience(userId, r.audience)))) continue;
      out.push(this.offerView(p, await this.offerProgress(userId, p), done.has(p.id), now));
    }
    return out;
  }

  private async offerOrThrow(id: number) {
    const [p] = await this.db.select().from(promotions).where(eq(promotions.id, id));
    if (!p || p.type !== 'offer') throw new NotFoundException({ message: 'Offer not found', reason: 'not_found' });
    return p;
  }

  /** A player claims an offer once they have reached its target. */
  async claimOffer(userId: number, id: number, ip: string, fraud: FraudChecks, viaCode = false) {
    const p = await this.offerOrThrow(id);
    const now = new Date();
    const r = p.rules as OfferRules;
    // A promo-code offer is claimed by typing its code, never by its number.
    if (r.code && !viaCode) throw new NotFoundException({ message: 'Offer not found', reason: 'not_found' });
    if (!p.active) throw new ConflictException({ message: 'This offer is not available', reason: 'offer_closed' });
    if (p.startsAt && p.startsAt > now) throw new ConflictException({ message: 'This offer has not started yet', reason: 'offer_not_started' });
    if ((p.endsAt && p.endsAt <= now) || new Date(r.useBy) <= now) throw new ConflictException({ message: 'This offer has ended', reason: 'offer_ended' });
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, userId));
    if (u?.status !== 'active') throw new BadRequestException({ message: 'Your account must be active to claim offers', reason: 'not_active' });
    await fraud.assertNotFrozen(userId);
    const [already] = await this.db.select({ id: promotionGrants.id }).from(promotionGrants).where(eq(promotionGrants.reference, this.offerRef(id, userId)));
    if (already) throw new ConflictException({ message: 'You have already claimed this offer', reason: 'already_claimed' });
    if (!(await this.matchesAudience(userId, r.audience))) {
      throw new ForbiddenException({ message: `This ${r.code ? 'promo code' : 'offer'} is only for: ${describeAudience(r.audience).replace(/^Players who /, 'players who ')}.`, reason: 'not_eligible' });
    }
    const progress = await this.offerProgress(userId, p);
    if (r.target !== 'none' && progress < r.targetValue) {
      throw new ConflictException({ message: `Not yet: ${offerTargetText(r)} to ${r.code ? 'use this promo code' : 'claim this offer'}.`, reason: 'target_not_reached', progress, targetValue: r.targetValue });
    }
    if (await fraud.checkPromoClaim(userId, id, ip)) {
      throw new ForbiddenException({ message: 'This offer cannot be claimed from this account. Please contact support.', reason: 'claim_blocked' });
    }
    const res = await this.grant(this.offerGrant(p, userId, { ip, note: viaCode ? `Promo code ${r.code}` : 'Claimed by player' }));
    if (res.full) throw new ConflictException({ message: 'This promo code has been used up', reason: 'used_up' });
    if (!res.granted) throw new ConflictException({ message: 'You have already claimed this offer', reason: 'already_claimed' });
    return { claimed: true, reward: r.reward, amountCents: r.amountCents, useBy: r.useBy, freeBetId: res.freeBetId ?? null };
  }

  /** A player types a promo code: it is checked and claimed like the offer behind it. */
  async redeemCode(userId: number, input: string, ip: string, fraud: FraudChecks) {
    const code = input.trim().toUpperCase();
    if (!/^[A-Z0-9]{3,20}$/.test(code)) throw new NotFoundException({ message: 'This promo code is not valid', reason: 'invalid_code' });
    const [p] = await this.db
      .select()
      .from(promotions)
      .where(and(eq(promotions.type, 'offer'), eq(promotions.active, true), sql`${promotions.rules}->>'code' = ${code}`))
      .orderBy(desc(promotions.id))
      .limit(1);
    if (!p) throw new NotFoundException({ message: 'This promo code is not valid', reason: 'invalid_code' });
    const res = await this.claimOffer(userId, p.id, ip, fraud, true);
    return { ...res, code, name: p.name };
  }

  private offerGrant(p: typeof promotions.$inferSelect, userId: number, extra: { ip?: string; note: string; adminId?: number }): GrantInput {
    const r = p.rules as OfferRules;
    return {
      promotionId: p.id,
      userId,
      reference: this.offerRef(p.id, userId),
      amountCents: r.amountCents,
      baseAmountCents: r.amountCents,
      spec: { reward: r.reward, freeBetMinOddsMilli: r.freeBetMinOddsMilli, freeBetExpiryDays: 1 },
      source: `${p.name} (${r.code ? `promo code ${r.code}` : 'offer'})`.slice(0, 120),
      note: extra.note,
      adminId: extra.adminId,
      ip: extra.ip,
      expiresAt: new Date(r.useBy),
      limit: r.maxClaims || undefined,
      wageringRequiredCents: this.wageringFor(r, r.amountCents),
    };
  }

  private readonly givingAll = new Set<number>();

  /**
   * Gives the offer to every active player who isn't frozen and hasn't got it yet (no target needed).
   * Runs in the background; players already rewarded are skipped, so running it again is safe.
   */
  async giveOfferToAll(id: number, adminId: number) {
    const p = await this.offerOrThrow(id);
    if (new Date((p.rules as OfferRules).useBy) <= new Date()) throw new ConflictException({ message: 'The "use by" time has passed. Change it first.', reason: 'offer_ended' });
    if (this.givingAll.has(id)) throw new ConflictException({ message: 'This offer is already being given to all players', reason: 'in_progress' });
    // Everyone the offer is meant for ("who can get it"), who hasn't had it yet.
    const players = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.status, 'active'), isNull(users.frozenAt), audienceSql((p.rules as OfferRules).audience), sql`not exists (select 1 from promotion_grants g where g.promotion_id = ${id} and g.user_id = "users"."id")`))
      .orderBy(users.id);
    this.givingAll.add(id);
    const done = (async () => {
      let given = 0;
      try {
        for (const u of players) {
          const r = await this.grant(this.offerGrant(p, u.id, { note: 'Given to all players', adminId })).catch((e) => {
            this.logger.error(`offer ${id} for player ${u.id}: ${(e as Error).message}`);
            return { granted: false };
          });
          if (r.granted) given++;
        }
        this.logger.log(`offer ${id} given to ${given} players`);
      } finally {
        this.givingAll.delete(id);
      }
      return given;
    })();
    this.lastGiveAll = done;
    return { players: players.length };
  }

  /** For tests: resolves when the last "give to all" run has finished. */
  lastGiveAll: Promise<number> = Promise.resolve(0);

  /**
   * Takes back every unused reward of this offer now: the unspent part of its bonuses and its
   * unused free bets. Money already won with them stays with the player.
   */
  async takeBackOffer(id: number) {
    await this.offerOrThrow(id);
    const now = new Date();
    const bonuses = await this.db
      .update(bonusGrants)
      .set({ expiresAt: now, updatedAt: now })
      .where(and(eq(bonusGrants.status, 'active'), like(bonusGrants.reference, `promo:offer:${id}:%`), isNull(bonusGrants.parentGrantId)))
      .returning({ id: bonusGrants.id, remaining: bonusGrants.remainingCents });
    if (bonuses.length) while ((await this.bonus.expire()).bonuses >= 500);
    const fbs = await this.db
      .update(freeBets)
      .set({ status: 'expired' })
      .where(and(eq(freeBets.status, 'available'), sql`${freeBets.id} in (select free_bet_id from promotion_grants where promotion_id = ${id} and free_bet_id is not null)`))
      .returning({ id: freeBets.id, amountCents: freeBets.amountCents });
    return {
      bonuses: bonuses.length,
      bonusCents: bonuses.reduce((a, b) => a + b.remaining, 0),
      freeBets: fbs.length,
      freeBetCents: fbs.reduce((a, b) => a + b.amountCents, 0),
    };
  }

  /* ---------------- free spins and bulk bonus for everyone (or a group) ---------------- */

  /** Active players who aren't frozen and meet the conditions (none = everyone). */
  private async audiencePlayers(audience: Audience | undefined) {
    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.status, 'active'), isNull(users.frozenAt), audienceSql(audience)))
      .orderBy(users.id);
    return rows.map((r) => r.id);
  }

  /** Runs `each` for every player in the background; one failure never stops the rest. */
  private runForAll(label: string, ids: number[], each: (userId: number) => Promise<boolean>) {
    const done = (async () => {
      let n = 0;
      for (const id of ids) {
        try {
          if (await each(id)) n++;
        } catch (e) {
          this.logger.error(`${label} for player ${id}: ${(e as Error).message}`);
        }
      }
      this.logger.log(`${label}: ${n} of ${ids.length} players`);
      return n;
    })();
    this.lastBulk = done;
    return done;
  }

  /** For tests: resolves when the last free-spins or bulk-bonus run has finished. */
  lastBulk: Promise<number> = Promise.resolve(0);

  /**
   * Gives Aviator free spins to every player it is for. `requestId` comes from the admin form, so a
   * double click (or running it again) never gives a player the same batch twice.
   */
  async giveFreeSpins(input: { audience: Audience; spins: number; spinValueCents: number; days: number; requestId: string }, adminId: number) {
    const s = this.settings.betting;
    if (!s.freeSpinsEnabled) throw new ConflictException({ message: 'Free spins are switched off in Settings', reason: 'free_spins_off' });
    if (input.spins > s.freeSpinMaxSpins) throw new BadRequestException({ message: `At most ${s.freeSpinMaxSpins} spins per player (see Settings)`, reason: 'too_many_spins' });
    const ids = await this.audiencePlayers(input.audience);
    const expiresAt = new Date(Date.now() + input.days * 86_400_000);
    const source = `Aviator free spins (${input.audience.length ? 'for a group' : 'for all players'})`;
    void this.runForAll('free spins', ids, async (userId) => {
      const [row] = await this.db
        .insert(freeSpins)
        .values({ userId, game: 'aviator', spins: input.spins, spinValueCents: input.spinValueCents, maxWinCents: s.freeSpinMaxWinCents, expiresAt, source, requestId: `${input.requestId}:${userId}`.slice(0, 64), createdByAdminId: adminId })
        .onConflictDoNothing()
        .returning({ id: freeSpins.id });
      if (!row) return false;
      await this.notifications.notifyUser(userId, 'bonus', `You received ${input.spins} Aviator free spins`, `${input.spins} free spins of ${formatUsd(input.spinValueCents)} each. Use them within ${input.days} day${input.days === 1 ? '' : 's'} on the Aviator page.`, '/bonuses');
      return true;
    });
    return { players: ids.length, totalCents: ids.length * input.spins * input.spinValueCents };
  }

  /** How many players a bulk grant would reach, and its most total value. */
  async bulkPreview(input: { what: 'give' | 'take'; audience: Audience; amountCents: number }) {
    const ids = await this.audiencePlayers(input.audience);
    if (input.what === 'give') return { players: ids.length, totalCents: ids.length * input.amountCents };
    // Take back: only players with bonus money, and never more than they hold.
    if (ids.length === 0) return { players: 0, totalCents: 0 };
    const rows = await this.db.execute<{ n: string; total: string }>(sql`
      select count(*) as n, coalesce(sum(least(b.held, ${input.amountCents})), 0) as total from (
        select user_id, sum(remaining_cents) as held from bonus_grants
        where status = 'active' and parent_grant_id is null and remaining_cents > 0 and expires_at > now()
          and user_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
        group by user_id) b`);
    return { players: Number(rows[0]?.n ?? 0), totalCents: Number(rows[0]?.total ?? 0) };
  }

  /**
   * Gives every player it is for the same bonus (to the Bonus wallet), or takes up to that much
   * bonus back from each. Deposits and winnings are never touched. `requestId` makes it safe to repeat.
   */
  async bulkBonus(input: { what: 'give' | 'take'; audience: Audience; amountCents: number; name: string; wagering: number; message?: string; requestId: string }, adminId: number) {
    const ids = await this.audiencePlayers(input.audience);
    if (input.what === 'take') {
      void this.runForAll('bulk bonus take-back', ids, async (userId) => {
        const taken = await this.db.transaction((tx) => this.bonus.takeBack(tx, { userId, amountCents: input.amountCents, reference: `bulk-take:${input.requestId}:${userId}`, reason: input.name, adminId }));
        if (taken <= 0) return false;
        await this.notifications.notifyUser(userId, 'bonus', 'Bonus removed', (input.message || `${formatUsd(taken)} was removed from your bonus account. ${input.name}`).slice(0, 500), '/bonuses');
        return true;
      });
      return { players: ids.length };
    }
    void this.runForAll('bulk bonus', ids, async (userId) => {
      const r = await this.grantTx({
        promotionId: null,
        userId,
        reference: `bulk:${input.requestId}:${userId}`,
        amountCents: input.amountCents,
        baseAmountCents: input.amountCents,
        spec: { reward: 'cash', freeBetMinOddsMilli: 1000, freeBetExpiryDays: 7 },
        source: `${input.name} (bonus)`.slice(0, 120),
        note: input.name.slice(0, 200),
        adminId,
        wageringRequiredCents: Math.round(input.amountCents * input.wagering),
      });
      if (!r.granted) return false;
      await this.notifications.notifyUser(userId, 'bonus', 'You received a bonus', (input.message || `${formatUsd(input.amountCents)} has been added to your bonus account. ${input.name}`).slice(0, 500), '/bonuses');
      return true;
    });
    return { players: ids.length };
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

import { BadRequestException, Body, Controller, Get, Inject, Injectable, Logger, Module, Patch, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { and, appSettings, desc, eq, freeBets, sql, streakDays, users, vipPayouts, type DbHandle } from '@betpro/db';
import {
  currentPeriodKey,
  DEFAULT_REWARD_SETTINGS,
  formatUsd,
  lastCompletedWeek,
  rewardSettingsProblem,
  streakRewardCents,
  vipCashbackCents,
  vipLevelIndex,
  zonedMidnight,
  type RewardSettings,
} from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { WalletModule } from '../wallet/wallet.module';
import { WalletService, type Tx } from '../wallet/wallet.service';
import { NotificationsService } from '../notifications/notifications.service';

const KEY = 'rewards';
const CACHE_MS = process.env.NODE_ENV === 'test' ? 0 : 5_000;
const n = (v: unknown) => Number(v ?? 0);
const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

/** Local calendar day before `day` ("YYYY-MM-DD"). */
const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * Loyalty rewards, set by staff:
 * - VIP cashback: every Monday, each player gets cashback on last week's own-money stakes (stakes
 *   minus refunds of void tickets) at the % of the level they reached. One payout per player per
 *   week (unique row + unique ledger reference), paid as money or as a free bet.
 * - Daily streak: the first real-money ticket of at least the minimum stake on a day keeps the
 *   streak going (or starts it again after a missed day) and gives that day's free bet. One row per
 *   player per day.
 */
@Injectable()
export class RewardsService {
  private readonly logger = new Logger(RewardsService.name);
  private cache: { at: number; value: RewardSettings } | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private get tz() {
    return this.config.REPORTS_TIMEZONE;
  }

  async settings(): Promise<RewardSettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const [row] = await this.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY));
    const saved = row?.value as Partial<RewardSettings> | undefined;
    const value: RewardSettings = { vip: { ...DEFAULT_REWARD_SETTINGS.vip, ...saved?.vip }, streak: { ...DEFAULT_REWARD_SETTINGS.streak, ...saved?.streak } };
    this.cache = { at: Date.now(), value };
    return value;
  }

  async saveSettings(value: RewardSettings, adminId: number) {
    const problem = rewardSettingsProblem(value);
    if (problem) throw new BadRequestException({ message: problem, reason: 'invalid_rewards' });
    await this.db
      .insert(appSettings)
      .values({ key: KEY, value, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.cache = null;
    return value;
  }

  private async addFreeBet(tx: Tx, userId: number, amountCents: number, minOddsMilli: number, expiryDays: number, source: string) {
    const [fb] = await tx
      .insert(freeBets)
      .values({ userId, amountCents, minOddsMilli, expiresAt: new Date(Date.now() + expiryDays * 86_400_000), source })
      .returning({ id: freeBets.id });
    return fb!.id;
  }

  /** Own-money stakes (minus refunds) per player between two instants: sports and Zoom tickets and casino bets. */
  private async stakesBetween(from: Date, to: Date, userId?: number) {
    return this.db.execute<{ user_id: number; stakes: string }>(sql`
      select a.user_id, -sum(e.amount_cents) as stakes
      from ledger_entries e
      join ledger_transactions t on t.id = e.transaction_id
      join wallet_accounts a on a.id = e.account_id and a.kind = 'player'
      where t.kind in ('stake', 'refund', 'casino_bet', 'casino_refund') and t.created_at >= ${from.toISOString()} and t.created_at < ${to.toISOString()}
        ${userId ? sql`and a.user_id = ${userId}` : sql``}
      group by a.user_id`).then(async (rows) => {
      // Stakes paid with EcoCash deposits that were not confirmed (yet) earn no cashback.
      const unconfirmed = await this.db.execute<{ user_id: number; s: string }>(sql`
        select d.user_id, sum(al.amount_cents) as s from manual_deposit_allocations al join manual_deposits d on d.id = al.deposit_id
        where d.status <> 'approved' and al.created_at >= ${from.toISOString()} and al.created_at < ${to.toISOString()} ${userId ? sql`and d.user_id = ${userId}` : sql``}
        group by d.user_id`);
      return rows.map((r) => ({ ...r, stakes: String(Number(r.stakes) - Number(unconfirmed.find((u) => Number(u.user_id) === Number(r.user_id))?.s ?? 0)) }));
    });
  }

  /* ---------------- VIP cashback (weekly) ---------------- */

  /** Pays last week's cashback to everyone who reached a level and was not paid yet. Safe to run often. */
  async payVipWeek(now = new Date()): Promise<number> {
    const s = await this.settings();
    if (!s.vip.enabled || !s.vip.levels.length) return 0;
    const week = lastCompletedWeek(this.tz, now);
    const rows = await this.stakesBetween(week.from, week.to);
    let paid = 0;
    for (const r of rows) {
      const stakes = n(r.stakes);
      const idx = vipLevelIndex(s.vip.levels, stakes);
      if (idx < 0) continue;
      const level = s.vip.levels[idx]!;
      const amount = vipCashbackCents(level, stakes);
      if (amount <= 0) continue;
      const userId = Number(r.user_id);
      const done = await this.db.transaction(async (tx) => {
        const [u] = await tx.select({ status: users.status }).from(users).where(eq(users.id, userId));
        if (u?.status !== 'active') return false;
        const [row] = await tx
          .insert(vipPayouts)
          .values({ userId, weekStart: week.key, levelName: level.name, stakesCents: stakes, amountCents: amount, reward: s.vip.reward })
          .onConflictDoNothing()
          .returning({ id: vipPayouts.id });
        if (!row) return false; // already paid for this week
        if (s.vip.reward === 'free_bet') {
          const fb = await this.addFreeBet(tx, userId, amount, s.vip.freeBetMinOddsMilli, s.vip.freeBetExpiryDays, `VIP ${level.name} cashback (week of ${week.key})`);
          await tx.update(vipPayouts).set({ freeBetId: fb }).where(eq(vipPayouts.id, row.id));
        } else {
          await this.wallet.post(tx, {
            kind: 'bonus',
            reference: `vip:${week.key}:${userId}`,
            description: `VIP ${level.name} cashback: ${pct(level.cashbackBp)} of ${formatUsd(stakes)} staked (week of ${week.key})`,
            legs: [
              { accountId: await this.wallet.systemAccountId('promotions', tx), amountCents: -amount },
              { accountId: await this.wallet.playerAccountId(userId, tx), amountCents: amount },
            ],
          });
        }
        return true;
      });
      if (!done) continue;
      paid++;
      await this.notifications
        .notifyUser(
          userId,
          'promotion',
          `VIP ${level.name} cashback`,
          s.vip.reward === 'free_bet'
            ? `You staked ${formatUsd(stakes)} last week: here is a ${formatUsd(amount)} free bet (${pct(level.cashbackBp)} cashback).`
            : `You staked ${formatUsd(stakes)} last week: ${formatUsd(amount)} cashback (${pct(level.cashbackBp)}) has been added to your balance.`,
          '/rewards',
        )
        .catch(() => undefined);
    }
    if (paid) this.logger.log(`VIP cashback for week ${week.key}: ${paid} player(s)`);
    return paid;
  }

  /* ---------------- daily streak ---------------- */

  /** Called after every real-money ticket, Zoom bet or casino bet. Never throws. */
  async onRealMoneyBet(userId: number, stakeCents: number, now = new Date()): Promise<void> {
    try {
      const s = await this.settings();
      if (!s.streak.enabled || stakeCents < s.streak.minStakeCents) return;
      const today = currentPeriodKey(this.tz, 'day', now);
      const got = await this.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${7_320_000_000 + userId})`);
        const [already] = await tx.select({ id: streakDays.id }).from(streakDays).where(and(eq(streakDays.userId, userId), eq(streakDays.day, today)));
        if (already) return null;
        const [prev] = await tx.select({ streakDay: streakDays.streakDay }).from(streakDays).where(and(eq(streakDays.userId, userId), eq(streakDays.day, dayBefore(today))));
        const streakDay = (prev?.streakDay ?? 0) + 1;
        const amount = streakRewardCents(s.streak.dayRewardsCents, streakDay);
        const fb = amount > 0 ? await this.addFreeBet(tx, userId, amount, s.streak.freeBetMinOddsMilli, s.streak.freeBetExpiryDays, `Daily streak: day ${streakDay}`) : null;
        await tx.insert(streakDays).values({ userId, day: today, streakDay, amountCents: amount, freeBetId: fb });
        return { streakDay, amount };
      });
      if (got && got.amount > 0)
        await this.notifications.notifyUser(userId, 'promotion', `Day ${got.streakDay} streak!`, `You played ${got.streakDay} day${got.streakDay === 1 ? '' : 's'} in a row: here is a ${formatUsd(got.amount)} free bet. Play again tomorrow to keep your streak.`, '/rewards').catch(() => undefined);
    } catch (err) {
      this.logger.warn(`Streak for player ${userId}: ${(err as Error).message}`);
    }
  }

  /* ---------------- views ---------------- */

  /** The player's rewards page. */
  async forPlayer(userId: number, now = new Date()) {
    const s = await this.settings();
    const weekKey = currentPeriodKey(this.tz, 'week', now);
    const [y, m, d] = weekKey.split('-').map(Number) as [number, number, number];
    const weekFrom = zonedMidnight(y, m, d, this.tz);
    const nextMonday = new Date(Date.UTC(y, m - 1, d + 7));
    const weekEnds = zonedMidnight(nextMonday.getUTCFullYear(), nextMonday.getUTCMonth() + 1, nextMonday.getUTCDate(), this.tz);
    const [mine] = await this.stakesBetween(weekFrom, now, userId);
    const stakes = Math.max(0, n(mine?.stakes));
    const idx = vipLevelIndex(s.vip.levels, stakes);
    const next = s.vip.levels[idx + 1] ?? null;
    const today = currentPeriodKey(this.tz, 'day', now);
    const recentDays = await this.db
      .select({ day: streakDays.day, streakDay: streakDays.streakDay, amountCents: streakDays.amountCents })
      .from(streakDays)
      .where(eq(streakDays.userId, userId))
      .orderBy(desc(streakDays.day))
      .limit(10);
    const last = recentDays[0];
    const alive = last && (last.day === today || last.day === dayBefore(today));
    const current = alive ? last!.streakDay : 0;
    const playedToday = last?.day === today;
    const nextDay = playedToday ? current + 1 : current + 1;
    const vipHistory = await this.db.select().from(vipPayouts).where(eq(vipPayouts.userId, userId)).orderBy(desc(vipPayouts.weekStart)).limit(10);
    return {
      vip: {
        enabled: s.vip.enabled,
        reward: s.vip.reward,
        levels: s.vip.levels.map((l) => ({ name: l.name, minWeeklyStakeCents: l.minWeeklyStakeCents, cashbackPercent: l.cashbackBp / 100, maxCashbackCents: l.maxCashbackCents })),
        weekStakesCents: stakes,
        level: idx >= 0 ? s.vip.levels[idx]!.name : null,
        levelIndex: idx,
        expectedCashbackCents: idx >= 0 ? vipCashbackCents(s.vip.levels[idx]!, stakes) : 0,
        next: next ? { name: next.name, neededCents: next.minWeeklyStakeCents - stakes } : null,
        weekEndsAt: weekEnds.toISOString(),
        history: vipHistory.map((h) => ({ weekStart: h.weekStart, level: h.levelName, stakesCents: h.stakesCents, amountCents: h.amountCents, reward: h.reward })),
      },
      streak: {
        enabled: s.streak.enabled,
        minStakeCents: s.streak.minStakeCents,
        dayRewardsCents: s.streak.dayRewardsCents,
        current,
        playedToday,
        nextRewardCents: streakRewardCents(s.streak.dayRewardsCents, nextDay),
        history: recentDays.map((r) => ({ day: r.day, streakDay: r.streakDay, amountCents: r.amountCents })),
      },
    };
  }

  /** Staff report: what was paid. */
  async report() {
    const [totals] = await this.db.execute<Record<string, string>>(sql`
      select
        coalesce((select sum(amount_cents) from vip_payouts), 0) as vip_total,
        (select count(*) from vip_payouts) as vip_count,
        coalesce((select sum(amount_cents) from streak_days), 0) as streak_total,
        (select count(*) from streak_days where amount_cents > 0) as streak_count`);
    const vip = await this.db.execute<Record<string, unknown>>(sql`
      select v.id, v.user_id, u.full_name, u.phone, v.week_start, v.level_name, v.stakes_cents, v.amount_cents, v.reward
      from vip_payouts v join users u on u.id = v.user_id order by v.id desc limit 50`);
    const streak = await this.db.execute<Record<string, unknown>>(sql`
      select s.id, s.user_id, u.full_name, u.phone, s.day, s.streak_day, s.amount_cents
      from streak_days s join users u on u.id = s.user_id where s.amount_cents > 0 order by s.id desc limit 50`);
    const who = (r: Record<string, unknown>) => ({ userId: n(r.user_id), name: (r.full_name as string | null) ?? null, phone: String(r.phone ?? '') });
    const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
    return {
      totals: { vipCents: n(totals!.vip_total), vipPayouts: n(totals!.vip_count), streakCents: n(totals!.streak_total), streakRewards: n(totals!.streak_count) },
      vip: vip.map((r) => ({ id: n(r.id), ...who(r), weekStart: day(r.week_start), level: String(r.level_name), stakesCents: n(r.stakes_cents), amountCents: n(r.amount_cents), reward: String(r.reward) })),
      streak: streak.map((r) => ({ id: n(r.id), ...who(r), day: day(r.day), streakDay: n(r.streak_day), amountCents: n(r.amount_cents) })),
    };
  }
}

@Controller('v1/rewards')
@UseGuards(PlayerGuard)
export class PlayerRewardsController {
  constructor(@Inject(RewardsService) private readonly rewards: RewardsService) {}

  @Get()
  mine(@CurrentPlayer() p: PlayerIdentity) {
    return this.rewards.forPlayer(p.id);
  }
}

const money = z.number().min(0).max(1_000_000).multipleOf(0.01);
const toCents = (v: number) => Math.round(v * 100);
const settingsBody = z.object({
  vip: z.object({
    enabled: z.boolean(),
    reward: z.enum(['cash', 'free_bet']),
    freeBetMinOdds: z.number().min(1).max(1000).multipleOf(0.01),
    freeBetExpiryDays: z.number().int().min(1).max(60),
    levels: z.array(z.object({ name: z.string().trim().min(1).max(40), minWeeklyStakeUsd: money, cashbackPercent: z.number().min(0).max(20).multipleOf(0.01), maxCashbackUsd: money })).min(1).max(10),
  }),
  streak: z.object({
    enabled: z.boolean(),
    minStakeUsd: money,
    dayRewardsUsd: z.array(z.number().min(0).max(1000).multipleOf(0.01)).min(1).max(14),
    freeBetMinOdds: z.number().min(1).max(1000).multipleOf(0.01),
    freeBetExpiryDays: z.number().int().min(1).max(60),
  }),
});

@Controller('admin/rewards')
@UseGuards(AdminGuard)
export class AdminRewardsController {
  constructor(
    @Inject(RewardsService) private readonly rewards: RewardsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async get() {
    return { settings: await this.rewards.settings(), report: await this.rewards.report() };
  }

  @Patch()
  @Roles('owner', 'admin')
  async save(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(settingsBody, body);
    const value: RewardSettings = {
      vip: {
        enabled: v.vip.enabled,
        reward: v.vip.reward,
        freeBetMinOddsMilli: Math.round(v.vip.freeBetMinOdds * 1000),
        freeBetExpiryDays: v.vip.freeBetExpiryDays,
        levels: v.vip.levels.map((l) => ({ name: l.name, minWeeklyStakeCents: toCents(l.minWeeklyStakeUsd), cashbackBp: Math.round(l.cashbackPercent * 100), maxCashbackCents: toCents(l.maxCashbackUsd) })),
      },
      streak: {
        enabled: v.streak.enabled,
        minStakeCents: toCents(v.streak.minStakeUsd),
        dayRewardsCents: v.streak.dayRewardsUsd.map(toCents),
        freeBetMinOddsMilli: Math.round(v.streak.freeBetMinOdds * 1000),
        freeBetExpiryDays: v.streak.freeBetExpiryDays,
      },
    };
    const saved = await this.rewards.saveSettings(value, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'rewards.settings', entity: 'settings', entityId: 'rewards', details: { ...saved }, ip });
    return saved;
  }
}

@Module({
  imports: [AuthModule, AdminModule, WalletModule],
  controllers: [PlayerRewardsController, AdminRewardsController],
  providers: [RewardsService],
  exports: [RewardsService],
})
export class RewardsModule {}

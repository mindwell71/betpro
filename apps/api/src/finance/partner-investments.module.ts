import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseIntPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { appSettings, asc, businessEntries, businessPartners, desc, eq, partnerDailyEarnings, partnerEarnings, partnerEnquiries, partnerPackages, partnerWithdrawals, sql, users, type DbHandle } from '@betpro/db';
import { normalizePhone, zonedMidnight } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { AnalyticsModule, AnalyticsService } from '../analytics/analytics.module';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { gatewayFeeBp, gatewayFeesCents } from './gateway-fees';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';
import { addDays, addMonths, addMonthsToDay, daysInMonth, FinanceModule, FinanceService, localDay } from './finance.module';

export interface PartnerRules {
  /** Earnings withdrawal requests allowed per calendar month. */
  earningsWithdrawalsPerMonth: number;
  /** Invested money can be asked back only this many months after it was invested. */
  capitalLockMonths: number;
  /** Invested money asked back is paid this many days after the request. */
  capitalNoticeDays: number;
  minWithdrawalCents: number;
  /** Earnings can be asked for only on this day of the month (1–28); 0 = any day. */
  earningsWithdrawalDay: number;
  /** The admin login that approves (pays or rejects) partner withdrawals. */
  approverEmail: string;
}
export const DEFAULT_PARTNER_RULES: PartnerRules = { earningsWithdrawalsPerMonth: 1, capitalLockMonths: 6, capitalNoticeDays: 30, minWithdrawalCents: 1000, earningsWithdrawalDay: 24, approverEmail: 'betprostar@gmail.com' };
/** At most this many days are worked out per partner in one run (catching up after downtime). */
const DAYS_PER_RUN = 120;
/** A partner's revenue share for one day: their % of the day's profit, up to their daily maximum; nothing on a loss. */
export function dayShare(profitCents: number, shareBp: number, maxDailyCents: number | null) {
  const share = profitCents > 0 ? Math.floor((profitCents * shareBp) / 10_000) : 0;
  return { shareCents: share, earnedCents: maxDailyCents && maxDailyCents > 0 ? Math.min(share, maxDailyCents) : share };
}
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
const RULES_KEY = 'partner_rules';
/** At most this many months are worked out per partner in one run (catching up after downtime). */
const MONTHS_PER_RUN = 24;

const n = (v: unknown) => Number(v ?? 0);
const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
const dayCount = (a: string, b: string) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86_400_000) + 1;
const maxDay = (a: string, b: string) => (a > b ? a : b);
const minDay = (a: string, b: string) => (a < b ? a : b);

/** Days of `month` that fall inside the earning period start..until (inclusive), up to `lastDay`. */
export function activeDaysIn(month: string, start: string | null, until: string | null, lastDay?: string): number {
  if (!start) return 0;
  let from = `${month}-01`;
  let to = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  if (lastDay) to = minDay(to, lastDay);
  from = maxDay(from, start);
  if (until) to = minDay(to, until);
  return to < from ? 0 : dayCount(from, to);
}

/**
 * One month's earnings for a partner: their % of the net profit for the days of the month inside
 * their earning period, after any loss carried in from earlier months, capped at the daily maximum.
 */
export function monthEarnings(input: { netCents: number; lossBroughtCents: number; ownershipBp: number; activeDays: number; monthDays: number; maxDailyCents: number | null }) {
  if (input.activeDays <= 0) return { shareCents: 0, earnedCents: 0, lossCarriedCents: input.lossBroughtCents };
  const base = input.netCents - input.lossBroughtCents;
  const shareCents = Math.floor((Math.max(0, base) * input.ownershipBp * input.activeDays) / (10_000 * input.monthDays));
  const earnedCents = input.maxDailyCents != null ? Math.min(shareCents, input.maxDailyCents * input.activeDays) : shareCents;
  return { shareCents, earnedCents, lossCarriedCents: Math.max(0, -base) };
}

/**
 * Partner investments: packages people can ask to join, each partner's earnings from the real net
 * profit, their earning period, and their withdrawal requests. Money only moves outside the site:
 * the owner records what was received and paid, the site keeps the books.
 */
@Injectable()
export class PartnerInvestmentsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
    @Inject(FinanceService) private readonly finance: FinanceService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private get db() {
    return this.handle.db;
  }
  private get tz() {
    return this.config.REPORTS_TIMEZONE;
  }
  private today(now = new Date()) {
    return localDay(this.tz, now);
  }

  /* ---------------- rules ---------------- */

  async rules(): Promise<PartnerRules> {
    const [row] = await this.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, RULES_KEY));
    return { ...DEFAULT_PARTNER_RULES, ...((row?.value as Partial<PartnerRules> | undefined) ?? {}) };
  }

  async setRules(value: PartnerRules, adminId: number) {
    await this.db
      .insert(appSettings)
      .values({ key: RULES_KEY, value, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByAdminId: adminId, updatedAt: new Date() } });
    return value;
  }

  /* ---------------- packages ---------------- */

  async packages(activeOnly: boolean) {
    const rows = await this.db
      .select()
      .from(partnerPackages)
      .where(activeOnly ? eq(partnerPackages.active, true) : undefined)
      .orderBy(asc(partnerPackages.sortOrder), asc(partnerPackages.investmentCents), asc(partnerPackages.id));
    return rows.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      investmentCents: p.investmentCents,
      ownershipBp: p.ownershipBp,
      capitalReturnable: p.capitalReturnable,
      maxDailyEarningsCents: p.maxDailyEarningsCents,
      durationDays: p.durationDays,
      active: p.active,
      sortOrder: p.sortOrder,
    }));
  }

  async savePackage(v: PackageInput, id?: number) {
    const values = {
      name: v.name,
      description: v.description || null,
      investmentCents: v.investmentCents,
      ownershipBp: Math.round(v.ownershipPercent * 100),
      capitalReturnable: v.capitalReturnable,
      maxDailyEarningsCents: v.maxDailyEarningsCents ?? null,
      durationDays: v.durationDays ?? null,
      active: v.active,
      sortOrder: v.sortOrder,
    };
    if (id) {
      const [row] = await this.db.update(partnerPackages).set({ ...values, updatedAt: new Date() }).where(eq(partnerPackages.id, id)).returning();
      if (!row) throw new NotFoundException({ message: 'Package not found', reason: 'not_found' });
      return row;
    }
    const [row] = await this.db.insert(partnerPackages).values(values).returning();
    return row!;
  }

  async removePackage(id: number) {
    const [row] = await this.db.delete(partnerPackages).where(eq(partnerPackages.id, id)).returning();
    if (!row) throw new NotFoundException({ message: 'Package not found', reason: 'not_found' });
    return row;
  }

  /* ---------------- earnings ---------------- */

  /** The company's net profit (betting + casino profit − business expenses) for local days fromDay..toDay. */
  async netProfit(fromDay: string, toDay: string) {
    const [y1, m1, d1] = fromDay.split('-').map(Number) as [number, number, number];
    const end = addDays(toDay, 1);
    const [y2, m2, d2] = end.split('-').map(Number) as [number, number, number];
    const report = await this.analytics.report(zonedMidnight(y1, m1, d1, this.tz), zonedMidnight(y2, m2, d2, this.tz));
    const [exp] = await this.db.execute<{ total: string }>(
      sql`select coalesce(sum(amount_cents), 0) as total from business_entries where kind = 'expense' and occurred_on >= ${fromDay}::date and occurred_on <= ${toDay}::date`,
    );
    // The payment gateway's fee on deposits is a business cost as well.
    const fees = await gatewayFeesCents(this.db, await gatewayFeeBp(this.db), { fromDay, toDay, tz: this.tz });
    return report.profit.siteProfitCents - n(exp?.total) - fees;
  }

  /**
   * Works out every finished month not done yet, for every partner. Safe to run again and again:
   * each (partner, month) is stored once. Returns how many months were added.
   */
  /** The site's profit for one local day (the Dashboard's "Profit": betting + casino, after bonuses and agents). */
  async dayProfit(day: string) {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    const [y2, m2, d2] = addDays(day, 1).split('-').map(Number) as [number, number, number];
    const r = await this.analytics.report(zonedMidnight(y, m, d, this.tz), zonedMidnight(y2, m2, d2, this.tz));
    return r.profit.siteProfitCents;
  }

  /**
   * Revenue share, day by day (worker job, runs by itself): every finished day not done yet, for
   * every active partner, earns their % of that day's site profit, up to their daily maximum.
   * Safe to run again and again: each (partner, day) is stored once.
   */
  async runEarnings(now = new Date()) {
    const yesterday = addDays(this.today(now), -1);
    const partners = await this.db.select().from(businessPartners).where(eq(businessPartners.active, true));
    const profitCache = new Map<string, number>();
    const profitOf = async (day: string) => {
      if (!profitCache.has(day)) profitCache.set(day, await this.dayProfit(day));
      return profitCache.get(day)!;
    };
    let added = 0;
    for (const p of partners) {
      if (!p.earningsStart) continue;
      const [lastDay] = await this.db.select({ day: partnerDailyEarnings.day }).from(partnerDailyEarnings).where(eq(partnerDailyEarnings.partnerId, p.id)).orderBy(desc(partnerDailyEarnings.day)).limit(1);
      // Months already worked out the old (monthly) way are not counted again.
      const [lastMonth] = await this.db.select({ month: partnerEarnings.month }).from(partnerEarnings).where(eq(partnerEarnings.partnerId, p.id)).orderBy(desc(partnerEarnings.month)).limit(1);
      let day = p.earningsStart;
      if (lastMonth) {
        const afterMonth = `${addMonths(lastMonth.month, 1)}-01`;
        if (afterMonth > day) day = afterMonth;
      }
      if (lastDay && addDays(lastDay.day, 1) > day) day = addDays(lastDay.day, 1);
      let earnedRun = 0;
      for (let i = 0; i < DAYS_PER_RUN && day <= yesterday; i++, day = addDays(day, 1)) {
        if (p.earningsUntil && day > p.earningsUntil) break;
        const profit = await profitOf(day);
        const r = dayShare(profit, p.ownershipBp, p.maxDailyEarningsCents);
        const [row] = await this.db
          .insert(partnerDailyEarnings)
          .values({ partnerId: p.id, day, profitCents: profit, shareBp: p.ownershipBp, shareCents: r.shareCents, earnedCents: r.earnedCents })
          .onConflictDoNothing()
          .returning({ id: partnerDailyEarnings.id });
        if (!row) break; // another run did it
        added++;
        earnedRun += r.earnedCents;
      }
      if (p.userId && earnedRun > 0)
        await this.notifications.notifyUser(p.userId, 'partner', 'New partner earnings', `You earned ${usd(earnedRun)} from BetProStar's daily profit.`, '/partner').catch(() => undefined);
    }
    return { added };
  }

  /** The old monthly way (months before daily revenue share), kept for history only. */
  async runMonthlyEarningsUnused(now = new Date()) {
    const lastMonth = addMonths(this.today(now).slice(0, 7), -1);
    const partners = await this.db.select().from(businessPartners).where(eq(businessPartners.active, true));
    const netCache = new Map<string, number>();
    const netOf = async (month: string) => {
      if (!netCache.has(month)) netCache.set(month, await this.netProfit(`${month}-01`, `${month}-${String(daysInMonth(month)).padStart(2, '0')}`));
      return netCache.get(month)!;
    };
    let added = 0;
    for (const p of partners) {
      if (!p.earningsStart) continue;
      const [last] = await this.db.select().from(partnerEarnings).where(eq(partnerEarnings.partnerId, p.id)).orderBy(desc(partnerEarnings.month)).limit(1);
      let month = last ? addMonths(last.month, 1) : p.earningsStart.slice(0, 7);
      let lossBrought = last?.lossCarriedCents ?? 0;
      for (let i = 0; i < MONTHS_PER_RUN && month <= lastMonth; i++, month = addMonths(month, 1)) {
        // Past the end of their earning period: wait (a renewal moves the end later).
        if (p.earningsUntil && `${month}-01` > p.earningsUntil) break;
        const monthDays = daysInMonth(month);
        const activeDays = activeDaysIn(month, p.earningsStart, p.earningsUntil);
        const netCents = await netOf(month);
        const r = monthEarnings({ netCents, lossBroughtCents: lossBrought, ownershipBp: p.ownershipBp, activeDays, monthDays, maxDailyCents: p.maxDailyEarningsCents });
        const [row] = await this.db
          .insert(partnerEarnings)
          .values({ partnerId: p.id, month, netProfitCents: netCents, lossBroughtCents: lossBrought, lossCarriedCents: r.lossCarriedCents, ownershipBp: p.ownershipBp, activeDays, shareCents: r.shareCents, earnedCents: r.earnedCents })
          .onConflictDoNothing()
          .returning({ id: partnerEarnings.id });
        if (!row) break; // another run did it
        added++;
        lossBrought = r.lossCarriedCents;
        if (p.userId && activeDays > 0)
          await this.notifications.notifyUser(
            p.userId,
            'partner',
            `Your partner earnings for ${month}`,
            r.earnedCents > 0 ? `You earned ${usd(r.earnedCents)} from the company’s net profit.` : 'There was no profit to share this month.',
            '/partner',
          );
      }
    }
    return { added };
  }

  /* ---------------- a partner's money ---------------- */

  private async money(partnerId: number, rules: PartnerRules, capitalReturnable: boolean, today: string) {
    const [sums] = await this.db.execute<{ invested: string; returned: string; distributed: string; earned: string; pending_capital: string; pending_earnings: string; requests_this_month: string }>(sql`
      select
        (select coalesce(sum(amount_cents), 0) from business_entries where partner_id = ${partnerId} and kind = 'investment') as invested,
        (select coalesce(sum(amount_cents), 0) from business_entries where partner_id = ${partnerId} and kind = 'capital_return') as returned,
        (select coalesce(sum(amount_cents), 0) from business_entries where partner_id = ${partnerId} and kind = 'distribution') as distributed,
        (select coalesce(sum(earned_cents), 0) from partner_earnings where partner_id = ${partnerId})
          + (select coalesce(sum(earned_cents), 0) from partner_daily_earnings where partner_id = ${partnerId}) as earned,
        (select coalesce(sum(amount_cents), 0) from partner_withdrawals where partner_id = ${partnerId} and kind = 'capital' and status = 'pending') as pending_capital,
        (select coalesce(sum(amount_cents), 0) from partner_withdrawals where partner_id = ${partnerId} and kind = 'earnings' and status = 'pending') as pending_earnings,
        (select count(*) from partner_withdrawals where partner_id = ${partnerId} and kind = 'earnings' and status <> 'rejected'
           and to_char(created_at at time zone ${this.tz}, 'YYYY-MM') = ${today.slice(0, 7)}) as requests_this_month`);
    const investments = await this.db
      .select({ amountCents: businessEntries.amountCents, occurredOn: businessEntries.occurredOn })
      .from(businessEntries)
      .where(sql`${businessEntries.partnerId} = ${partnerId} and ${businessEntries.kind} = 'investment'`)
      .orderBy(asc(businessEntries.occurredOn));
    const unlocks = investments.map((i) => ({ amountCents: i.amountCents, unlocksOn: addMonthsToDay(i.occurredOn, rules.capitalLockMonths) }));
    const unlockedInvested = unlocks.filter((u) => u.unlocksOn <= today).reduce((a, u) => a + u.amountCents, 0);
    const invested = n(sums?.invested);
    const returned = n(sums?.returned);
    const pendingCapital = n(sums?.pending_capital);
    const earned = n(sums?.earned);
    const distributed = n(sums?.distributed);
    const pendingEarnings = n(sums?.pending_earnings);
    const requestsThisMonth = n(sums?.requests_this_month);
    return {
      investedCents: invested,
      capitalReturnedCents: returned,
      capitalInBusinessCents: invested - returned,
      pendingCapitalCents: pendingCapital,
      capitalAvailableCents: capitalReturnable ? Math.max(0, unlockedInvested - returned - pendingCapital) : 0,
      nextUnlockOn: capitalReturnable ? (unlocks.find((u) => u.unlocksOn > today)?.unlocksOn ?? null) : null,
      earnedCents: earned,
      paidOutCents: distributed,
      pendingEarningsCents: pendingEarnings,
      earningsAvailableCents: Math.max(0, earned - distributed - pendingEarnings),
      earningsRequestsLeft: Math.max(0, rules.earningsWithdrawalsPerMonth - requestsThisMonth),
    };
  }

  private async partnerOf(userId: number) {
    const [p] = await this.db.select().from(businessPartners).where(eq(businessPartners.userId, userId));
    if (!p || !p.active) throw new ForbiddenException({ message: 'This page is for BetProStar partners only', reason: 'not_partner' });
    return p;
  }

  async isPartner(userId: number) {
    const [p] = await this.db.select({ id: businessPartners.id }).from(businessPartners).where(sql`${businessPartners.userId} = ${userId} and ${businessPartners.active}`);
    return Boolean(p);
  }

  /** Everything a partner sees on their dashboard. */
  async dashboard(userId: number, now = new Date()) {
    const p = await this.partnerOf(userId);
    const today = this.today(now);
    const rules = await this.rules();
    const [money, history, requests, pkg, lastRow] = await Promise.all([
      this.money(p.id, rules, p.capitalReturnable, today),
      this.db.select().from(partnerEarnings).where(eq(partnerEarnings.partnerId, p.id)).orderBy(desc(partnerEarnings.month)).limit(36),
      this.db.select().from(partnerWithdrawals).where(eq(partnerWithdrawals.partnerId, p.id)).orderBy(desc(partnerWithdrawals.id)).limit(50),
      p.packageId ? this.db.select().from(partnerPackages).where(eq(partnerPackages.id, p.packageId)).then((r) => r[0]) : undefined,
      this.db.select({ lossCarriedCents: partnerEarnings.lossCarriedCents }).from(partnerEarnings).where(eq(partnerEarnings.partnerId, p.id)).orderBy(desc(partnerEarnings.month)).limit(1),
    ]);
    const expired = Boolean(p.earningsUntil && p.earningsUntil < today);
    const days = await this.db.select().from(partnerDailyEarnings).where(eq(partnerDailyEarnings.partnerId, p.id)).orderBy(desc(partnerDailyEarnings.day)).limit(62);
    // Today so far: an estimate until the day is over.
    const inPeriod = !expired && Boolean(p.earningsStart && p.earningsStart <= today);
    const todayProfit = inPeriod ? await this.dayProfit(today) : 0;
    const todayEstimate = inPeriod ? dayShare(todayProfit, p.ownershipBp, p.maxDailyEarningsCents).earnedCents : 0;
    const monthKey = today.slice(0, 7);
    const thisMonthDaily = days.filter((d) => d.day.startsWith(monthKey)).reduce((a, d) => a + d.earnedCents, 0);
    // This month so far (an estimate until the month is over).
    const month = today.slice(0, 7);
    const activeDays = expired ? 0 : activeDaysIn(month, p.earningsStart, p.earningsUntil, today);
    let thisMonth = { netProfitCents: 0, estimateCents: 0, activeDays };
    if (activeDays > 0) {
      const net = await this.netProfit(`${month}-01`, today);
      const r = monthEarnings({ netCents: net, lossBroughtCents: lastRow[0]?.lossCarriedCents ?? 0, ownershipBp: p.ownershipBp, activeDays, monthDays: daysInMonth(month), maxDailyCents: p.maxDailyEarningsCents });
      thisMonth = { netProfitCents: net, estimateCents: r.earnedCents, activeDays };
    }
    return {
      name: p.name,
      ownershipBp: p.ownershipBp,
      packageName: pkg?.name ?? null,
      capitalReturnable: p.capitalReturnable,
      maxDailyEarningsCents: p.maxDailyEarningsCents,
      earningsStart: p.earningsStart,
      earningsUntil: p.earningsUntil,
      daysLeft: p.earningsUntil && !expired ? dayCount(today, p.earningsUntil) : null,
      expired,
      ...money,
      thisMonth,
      lossToMakeUpCents: lastRow[0]?.lossCarriedCents ?? 0,
      today: { day: today, estimateCents: todayEstimate },
      thisMonthEarnedCents: thisMonthDaily,
      daily: days.map((d) => ({ day: d.day, profitCents: d.profitCents, shareBp: d.shareBp, shareCents: d.shareCents, earnedCents: d.earnedCents })),
      withdrawalDay: rules.earningsWithdrawalDay ?? 0,
      history: history.map((h) => ({
        month: h.month,
        netProfitCents: h.netProfitCents,
        lossBroughtCents: h.lossBroughtCents,
        ownershipBp: h.ownershipBp,
        activeDays: h.activeDays,
        shareCents: h.shareCents,
        earnedCents: h.earnedCents,
      })),
      requests: requests.map((w) => ({ id: w.id, kind: w.kind, amountCents: w.amountCents, status: w.status, payableOn: w.payableOn, rejectReason: w.rejectReason, createdAt: w.createdAt.toISOString() })),
      rules,
    };
  }

  async requestWithdrawal(userId: number, input: { kind: 'earnings' | 'capital'; amountCents: number; note?: string }, now = new Date()) {
    const p = await this.partnerOf(userId);
    const today = this.today(now);
    const rules = await this.rules();
    if (input.amountCents < rules.minWithdrawalCents)
      throw new BadRequestException({ message: `The smallest withdrawal is ${usd(rules.minWithdrawalCents)}`, reason: 'below_minimum' });
    return this.db.transaction(async (tx) => {
      // One request at a time per partner, so two at once cannot both pass the checks.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('partner_withdrawal'), ${p.id})`);
      const money = await this.money(p.id, rules, p.capitalReturnable, today);
      let payableOn = today;
      if (input.kind === 'earnings') {
        const wd = rules.earningsWithdrawalDay ?? 0;
        if (wd > 0 && Number(today.slice(8, 10)) !== wd)
          throw new BadRequestException({ message: `Earnings can be asked for on the ${ordinal(wd)} of each month.`, reason: 'withdrawal_day' });
        if (money.earningsRequestsLeft <= 0)
          throw new BadRequestException({ message: `You can ask for your earnings ${rules.earningsWithdrawalsPerMonth === 1 ? 'once' : `${rules.earningsWithdrawalsPerMonth} times`} a month. Try again next month.`, reason: 'monthly_limit' });
        if (input.amountCents > money.earningsAvailableCents)
          throw new BadRequestException({ message: `You can withdraw at most ${usd(money.earningsAvailableCents)} of your earnings`, reason: 'over_available' });
      } else {
        if (!p.capitalReturnable) throw new BadRequestException({ message: 'Your agreement does not give the invested money back', reason: 'capital_not_returnable' });
        if (input.amountCents > money.capitalAvailableCents)
          throw new BadRequestException({
            message:
              money.capitalAvailableCents > 0
                ? `You can ask back at most ${usd(money.capitalAvailableCents)} of your invested money now`
                : `Invested money can be asked back ${rules.capitalLockMonths} months after it was invested${money.nextUnlockOn ? ` (from ${money.nextUnlockOn})` : ''}`,
            reason: 'capital_locked',
          });
        payableOn = addDays(today, rules.capitalNoticeDays);
      }
      const [row] = await tx
        .insert(partnerWithdrawals)
        .values({ partnerId: p.id, kind: input.kind, amountCents: input.amountCents, payableOn, note: input.note || null })
        .returning();
      return row!;
    });
  }

  /* ---------------- owner ---------------- */

  async overview() {
    const today = this.today();
    const rules = await this.rules();
    const [packages, withdrawals, earnings, partners, enquiries] = await Promise.all([
      this.packages(false),
      this.db
        .select({ w: partnerWithdrawals, name: businessPartners.name, phone: users.phone, decidedBy: sql<string | null>`(select email from admin_users au where au.id = ${partnerWithdrawals.decidedByAdminId})` })
        .from(partnerWithdrawals)
        .innerJoin(businessPartners, eq(businessPartners.id, partnerWithdrawals.partnerId))
        .leftJoin(users, eq(users.id, businessPartners.userId))
        .orderBy(sql`${partnerWithdrawals.status} = 'pending' desc`, desc(partnerWithdrawals.id))
        .limit(100),
      this.db
        .select({ e: partnerEarnings, name: businessPartners.name })
        .from(partnerEarnings)
        .innerJoin(businessPartners, eq(businessPartners.id, partnerEarnings.partnerId))
        .orderBy(desc(partnerEarnings.month), asc(businessPartners.name))
        .limit(100),
      this.db
        .select({ p: businessPartners, phone: users.phone, packageName: partnerPackages.name })
        .from(businessPartners)
        .leftJoin(users, eq(users.id, businessPartners.userId))
        .leftJoin(partnerPackages, eq(partnerPackages.id, businessPartners.packageId))
        .orderBy(desc(businessPartners.active), asc(businessPartners.id)),
      this.db
        .select({ q: partnerEnquiries, packageName: partnerPackages.name })
        .from(partnerEnquiries)
        .innerJoin(partnerPackages, eq(partnerPackages.id, partnerEnquiries.packageId))
        .where(sql`${partnerEnquiries.status} <> 'closed' and ${partnerEnquiries.partnerId} is null`)
        .orderBy(desc(partnerEnquiries.id))
        .limit(100),
    ]);
    const daily = await this.db
      .select({ e: partnerDailyEarnings, name: businessPartners.name })
      .from(partnerDailyEarnings)
      .innerJoin(businessPartners, eq(businessPartners.id, partnerDailyEarnings.partnerId))
      .orderBy(desc(partnerDailyEarnings.day), asc(businessPartners.name))
      .limit(300);
    // Live: today's site profit so far, and each partner's share of it (an estimate until the day ends).
    const todayProfit = await this.dayProfit(today).catch(() => 0);
    const monthKey = today.slice(0, 7);
    const monthRows = await this.db.execute<{ partner_id: number; earned: string }>(sql`
      select partner_id, coalesce(sum(earned_cents), 0) as earned from partner_daily_earnings
      where to_char(day, 'YYYY-MM') = ${monthKey} group by partner_id`);
    const monthOf = new Map(monthRows.map((m) => [Number(m.partner_id), n(m.earned)]));
    const partnerRows = await Promise.all(
      partners.map(async ({ p, phone, packageName }) => ({
        todayEstimateCents: p.active && p.earningsStart && p.earningsStart <= today && !(p.earningsUntil && p.earningsUntil < today) ? dayShare(todayProfit, p.ownershipBp, p.maxDailyEarningsCents).earnedCents : 0,
        thisMonthCents: monthOf.get(p.id) ?? 0,
        id: p.id,
        name: p.name,
        accountPhone: phone,
        packageName,
        ownershipBp: p.ownershipBp,
        active: p.active,
        earningsStart: p.earningsStart,
        earningsUntil: p.earningsUntil,
        expired: Boolean(p.earningsUntil && p.earningsUntil < today),
        capitalReturnable: p.capitalReturnable,
        maxDailyEarningsCents: p.maxDailyEarningsCents,
        ...(await this.money(p.id, rules, p.capitalReturnable, today)),
      })),
    );
    return {
      rules,
      packages,
      today: { day: today, profitCents: todayProfit, partnersCents: partnerRows.reduce((a, r) => a + r.todayEstimateCents, 0) },
      partners: partnerRows,
      totals: {
        capitalInBusinessCents: partnerRows.reduce((a, r) => a + r.capitalInBusinessCents, 0),
        earnedCents: partnerRows.reduce((a, r) => a + r.earnedCents, 0),
        owedCents: partnerRows.reduce((a, r) => a + Math.max(0, r.earnedCents - r.paidOutCents), 0),
        pendingRequests: withdrawals.filter((w) => w.w.status === 'pending').length,
      },
      withdrawals: withdrawals.map(({ w, name, phone, decidedBy }) => ({
        decidedBy,
        id: w.id,
        partnerId: w.partnerId,
        partnerName: name,
        accountPhone: phone,
        kind: w.kind,
        amountCents: w.amountCents,
        status: w.status,
        payableOn: w.payableOn,
        note: w.note,
        rejectReason: w.rejectReason,
        createdAt: w.createdAt.toISOString(),
        decidedAt: w.decidedAt?.toISOString() ?? null,
      })),
      daily: daily.map(({ e, name }) => ({ partnerId: e.partnerId, partnerName: name, day: e.day, profitCents: e.profitCents, shareBp: e.shareBp, shareCents: e.shareCents, earnedCents: e.earnedCents })),
      earnings: earnings.map(({ e, name }) => ({ partnerId: e.partnerId, partnerName: name, month: e.month, netProfitCents: e.netProfitCents, lossBroughtCents: e.lossBroughtCents, activeDays: e.activeDays, shareCents: e.shareCents, earnedCents: e.earnedCents })),
      packageRequests: enquiries.map(({ q, packageName }) => ({ id: q.id, fullName: q.fullName, phone: q.phone, packageId: q.packageId, packageName, message: q.message, status: q.status, createdAt: q.createdAt.toISOString() })),
    };
  }

  /**
   * Only the approver login (betprostar@gmail.com by default) pays or rejects partner withdrawals.
   * If no admin login has that email yet, any owner can (so nobody is ever locked out).
   */
  async assertApprover(adminEmail: string) {
    const { approverEmail } = await this.rules();
    const want = (approverEmail || '').toLowerCase();
    if (!want || adminEmail.toLowerCase() === want) return;
    const [exists] = await this.db.execute<{ n: string }>(sql`select count(*) as n from admin_users where lower(email) = ${want} and active`);
    if (Number(exists?.n ?? 0) > 0) throw new ForbiddenException({ message: `Only ${approverEmail} can approve partner withdrawals.`, reason: 'not_approver' });
  }

  async pendingCount() {
    const [row] = await this.db.select({ n: sql<number>`count(*)::int` }).from(partnerWithdrawals).where(eq(partnerWithdrawals.status, 'pending'));
    return row?.n ?? 0;
  }

  async markPaid(id: number, adminId: number) {
    const today = this.today();
    const done = await this.db.transaction(async (tx) => {
      const [w] = await tx.select().from(partnerWithdrawals).where(eq(partnerWithdrawals.id, id)).for('update');
      if (!w) throw new NotFoundException({ message: 'Request not found', reason: 'not_found' });
      if (w.status !== 'pending') throw new BadRequestException({ message: 'This request was already decided', reason: 'already_decided' });
      const [entry] = await tx
        .insert(businessEntries)
        .values({
          kind: w.kind === 'earnings' ? 'distribution' : 'capital_return',
          category: w.kind === 'earnings' ? 'Partner earnings' : 'Partner capital returned',
          amountCents: w.amountCents,
          note: `Partner request #${w.id}`,
          occurredOn: today,
          partnerId: w.partnerId,
          createdByAdminId: adminId,
        })
        .returning({ id: businessEntries.id });
      await tx.update(partnerWithdrawals).set({ status: 'paid', entryId: entry!.id, decidedByAdminId: adminId, decidedAt: new Date() }).where(eq(partnerWithdrawals.id, id));
      return w;
    });
    await this.tell(done.partnerId, 'Your partner withdrawal was paid', `${usd(done.amountCents)} of your ${done.kind === 'earnings' ? 'earnings' : 'invested money'} was paid to you.`);
    return { ok: true };
  }

  async reject(id: number, reason: string, adminId: number) {
    const [w] = await this.db
      .update(partnerWithdrawals)
      .set({ status: 'rejected', rejectReason: reason, decidedByAdminId: adminId, decidedAt: new Date() })
      .where(sql`${partnerWithdrawals.id} = ${id} and ${partnerWithdrawals.status} = 'pending'`)
      .returning();
    if (!w) throw new BadRequestException({ message: 'Request not found or already decided', reason: 'already_decided' });
    await this.tell(w.partnerId, 'Your partner withdrawal was not approved', reason);
    return { ok: true };
  }

  private async tell(partnerId: number, title: string, body: string) {
    const [p] = await this.db.select({ userId: businessPartners.userId }).from(businessPartners).where(eq(businessPartners.id, partnerId));
    if (p?.userId) await this.notifications.notifyUser(p.userId, 'partner', title, body, '/partner');
  }

  /**
   * The owner confirms a package request: the agreement is signed and the money was received outside
   * the site. Makes them a partner on the package's terms (or renews their earning period) and records
   * the money they invested.
   */
  async approveRequest(enquiryId: number, input: { investmentCents?: number }, adminId: number) {
    const [q] = await this.db.select().from(partnerEnquiries).where(eq(partnerEnquiries.id, enquiryId));
    if (!q) throw new NotFoundException({ message: 'Request not found', reason: 'not_found' });
    if (q.partnerId || q.status === 'closed') throw new BadRequestException({ message: 'This request was already handled', reason: 'already_decided' });
    if (!q.packageId) throw new BadRequestException({ message: 'This request is not for a package', reason: 'no_package' });
    const [pkg] = await this.db.select().from(partnerPackages).where(eq(partnerPackages.id, q.packageId));
    if (!pkg) throw new BadRequestException({ message: 'That package no longer exists', reason: 'no_package' });
    const amount = input.investmentCents ?? pkg.investmentCents;
    const today = this.today();
    let userId = q.userId;
    if (!userId) {
      const phone = normalizePhone(q.phone, 'ZW');
      if (phone) userId = (await this.db.select({ id: users.id }).from(users).where(eq(users.phone, phone.e164)))[0]?.id ?? null;
    }
    const [existing] = userId ? await this.db.select().from(businessPartners).where(eq(businessPartners.userId, userId)) : [];
    const periodFrom = (start: string) => (pkg.durationDays ? addDays(start, pkg.durationDays - 1) : '');
    let partnerId: number;
    if (existing) {
      // Renewal: a new earning period on the package's terms, starting when the current one ends.
      const expired = Boolean(existing.earningsUntil && existing.earningsUntil < today);
      const nextStart = existing.earningsUntil && !expired ? addDays(existing.earningsUntil, 1) : today;
      const row = await this.finance.savePartner(
        {
          name: existing.name,
          ownershipBp: pkg.ownershipBp,
          note: existing.note ?? undefined,
          active: true,
          capitalReturnable: pkg.capitalReturnable,
          maxDailyEarningsCents: pkg.maxDailyEarningsCents,
          packageId: pkg.id,
          earningsStart: expired || !existing.earningsStart ? today : undefined,
          earningsUntil: existing.earningsUntil === null && !expired && existing.earningsStart ? (pkg.durationDays ? periodFrom(today) : '') : periodFrom(nextStart),
        },
        existing.id,
      );
      partnerId = row.id;
    } else {
      const row = await this.finance.savePartner({
        name: q.fullName,
        ownershipBp: pkg.ownershipBp,
        active: true,
        userId: userId ?? null,
        capitalReturnable: pkg.capitalReturnable,
        maxDailyEarningsCents: pkg.maxDailyEarningsCents,
        packageId: pkg.id,
        earningsStart: today,
        earningsUntil: periodFrom(today),
      });
      partnerId = row.id;
    }
    await this.finance.add({ kind: 'investment', category: 'Partner investment', amountCents: amount, note: `${pkg.name} package (request #${q.id})`, occurredOn: today, partnerId }, adminId);
    await this.db.update(partnerEnquiries).set({ status: 'closed', partnerId, updatedAt: new Date() }).where(eq(partnerEnquiries.id, q.id));
    if (userId)
      await this.notifications.notifyUser(userId, 'partner', existing ? 'Your partnership was renewed' : 'Welcome, partner', `Your ${pkg.name} partnership is active. See your earnings on your partner dashboard.`, '/partner');
    return { partnerId, renewed: Boolean(existing), linked: Boolean(userId) };
  }
}

const packageSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(500).optional(),
  investmentCents: z.number().int().min(100).max(100_000_000_000),
  ownershipPercent: z.number().min(0.01).max(100).multipleOf(0.01),
  capitalReturnable: z.boolean(),
  maxDailyEarningsCents: z.number().int().min(1).max(100_000_000).nullable().optional(),
  durationDays: z.number().int().min(1).max(3650).nullable().optional(),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
});
type PackageInput = z.infer<typeof packageSchema>;
const rulesSchema = z.object({
  earningsWithdrawalsPerMonth: z.number().int().min(1).max(31),
  earningsWithdrawalDay: z.number().int().min(0).max(28).default(24),
  approverEmail: z.string().trim().toLowerCase().email().max(200).default('betprostar@gmail.com'),
  capitalLockMonths: z.number().int().min(0).max(120),
  capitalNoticeDays: z.number().int().min(0).max(365),
  minWithdrawalCents: z.number().int().min(100).max(100_000_000),
});
const withdrawalSchema = z.object({ kind: z.enum(['earnings', 'capital']), amountCents: z.number().int().min(1).max(100_000_000_000), note: z.string().trim().max(300).optional() });
const rejectSchema = z.object({ reason: z.string().trim().min(3, 'Write a short reason').max(300) });
const approveSchema = z.object({ investmentCents: z.number().int().min(100).max(100_000_000_000).optional(), confirmed: z.literal(true, { message: 'Confirm that the agreement is signed and the money was received' }) });

@Controller('v1')
export class PartnerController {
  constructor(@Inject(PartnerInvestmentsService) private readonly svc: PartnerInvestmentsService) {}

  /** Partnership packages shown on the "Become a partner" page. */
  @Get('partner-packages')
  async packages() {
    return { data: await this.svc.packages(true) };
  }

  @Get('partner')
  @UseGuards(PlayerGuard)
  async dashboard(@CurrentPlayer() p: PlayerIdentity) {
    return this.svc.dashboard(p.id);
  }

  @Post('partner/withdrawals')
  @HttpCode(201)
  @UseGuards(PlayerGuard)
  async withdraw(@Body() body: unknown, @CurrentPlayer() p: PlayerIdentity) {
    return this.svc.requestWithdrawal(p.id, parse(withdrawalSchema, body));
  }
}

/** Partner investments: only the owner sees and changes it. */
@Controller('admin/partner-investments')
@UseGuards(AdminGuard)
@Roles('owner')
export class AdminPartnerInvestmentsController {
  constructor(
    @Inject(PartnerInvestmentsService) private readonly svc: PartnerInvestmentsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async overview() {
    return this.svc.overview();
  }

  @Get('pending-count')
  async pending() {
    return { pending: await this.svc.pendingCount() };
  }

  @Post('run-earnings')
  @HttpCode(200)
  async run(@CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.svc.runEarnings();
    await this.audit.record({ adminId: admin.id, action: 'partner.earnings_run', entity: 'partner_earnings', details: r, ip });
    return r;
  }

  @Put('rules')
  async rules(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(rulesSchema, body);
    await this.svc.setRules(v, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'partner.rules', entity: 'app_settings', entityId: 'partner_rules', details: v, ip });
    return v;
  }

  @Post('packages')
  @HttpCode(201)
  async addPackage(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(packageSchema, body);
    const row = await this.svc.savePackage(v);
    await this.audit.record({ adminId: admin.id, action: 'partner.package_add', entity: 'partner_package', entityId: row.id, details: v, ip });
    return row;
  }

  @Patch('packages/:id')
  async editPackage(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(packageSchema, body);
    const row = await this.svc.savePackage(v, id);
    await this.audit.record({ adminId: admin.id, action: 'partner.package_edit', entity: 'partner_package', entityId: id, details: v, ip });
    return row;
  }

  @Delete('packages/:id')
  async removePackage(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const row = await this.svc.removePackage(id);
    await this.audit.record({ adminId: admin.id, action: 'partner.package_delete', entity: 'partner_package', entityId: id, details: { name: row.name }, ip });
    return { ok: true };
  }

  @Post('withdrawals/:id/paid')
  @HttpCode(200)
  async paid(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    await this.svc.assertApprover(admin.email);
    const r = await this.svc.markPaid(id, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'partner.withdrawal_paid', entity: 'partner_withdrawal', entityId: id, details: {}, ip });
    return r;
  }

  @Post('withdrawals/:id/reject')
  @HttpCode(200)
  async reject(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(rejectSchema, body);
    await this.svc.assertApprover(admin.email);
    const r = await this.svc.reject(id, v.reason, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'partner.withdrawal_reject', entity: 'partner_withdrawal', entityId: id, details: v, ip });
    return r;
  }

  @Post('requests/:id/approve')
  @HttpCode(200)
  async approve(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(approveSchema, body);
    const r = await this.svc.approveRequest(id, v, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'partner.request_approve', entity: 'partner_enquiry', entityId: id, details: { ...r, investmentCents: v.investmentCents }, ip });
    return r;
  }
}

@Module({
  imports: [AdminModule, AuthModule, AnalyticsModule, FinanceModule, NotificationsModule],
  controllers: [PartnerController, AdminPartnerInvestmentsController],
  providers: [PartnerInvestmentsService],
  exports: [PartnerInvestmentsService],
})
export class PartnerInvestmentsModule {}

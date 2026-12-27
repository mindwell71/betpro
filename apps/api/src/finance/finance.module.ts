import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseIntPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { and, appSettings, asc, bankChecks, businessEntries, businessPartners, desc, eq, partnerPackages, sql, users, type DbHandle } from '@betpro/db';
import { normalizePhone, PERIOD_PRESETS, PeriodError, resolvePeriod } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { GATEWAY_FEE_KEY, gatewayFeeBp, gatewayFeeSettings, gatewayFeesCents } from './gateway-fees';
import { AnalyticsModule, AnalyticsService } from '../analytics/analytics.module';

type Kind = 'investment' | 'expense' | 'distribution' | 'capital_return';

export interface PartnerInput {
  name: string;
  ownershipBp: number;
  note?: string;
  active: boolean;
  /** Phone of their BetProStar account ('' = not linked; undefined = keep). */
  accountPhone?: string;
  /** Link to this account directly (wins over accountPhone). */
  userId?: number | null;
  capitalReturnable?: boolean;
  maxDailyEarningsCents?: number | null;
  earningsStart?: string;
  /** Last day of the earning period ('' = no end; undefined = keep). */
  earningsUntil?: string;
  packageId?: number | null;
}
const n = (v: unknown) => Number(v ?? 0);

/** Today's date ('YYYY-MM-DD') in the reports time zone. */
export function localDay(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
/** 'YYYY-MM' moved by k months. */
export function addMonths(month: string, k: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const t = y * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
/** 'YYYY-MM-DD' moved by k days. */
export function addDays(day: string, k: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + k)).toISOString().slice(0, 10);
}
/** 'YYYY-MM-DD' moved by k months (the day is kept, or the month's last day). */
export function addMonthsToDay(day: string, k: number): string {
  const month = addMonths(day.slice(0, 7), k);
  const last = daysInMonth(month);
  return `${month}-${String(Math.min(Number(day.slice(8)), last)).padStart(2, '0')}`;
}
export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * The owner's business books: money invested into the business and business expenses. They are
 * kept apart from the player ledger (no wallet ever changes). Net profit = site profit from
 * betting (Analytics) − expenses. Investment is capital, not income, so it is never counted as profit;
 * "paid back" shows how much of it the net profit has earned back so far.
 */
@Injectable()
export class FinanceService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** For the controller's small settings routes. */
  get database() {
    return this.db;
  }

  private get db() {
    return this.handle.db;
  }

  async add(input: { kind: Kind; category: string; amountCents: number; note?: string; occurredOn: string; partnerId?: number }, adminId: number) {
    if (input.kind === 'distribution' && !input.partnerId) throw new BadRequestException({ message: 'Choose the partner who received this payment', reason: 'partner_required' });
    if (input.partnerId) {
      const [partner] = await this.db.select({ id: businessPartners.id }).from(businessPartners).where(eq(businessPartners.id, input.partnerId));
      if (!partner) throw new BadRequestException({ message: 'Partner not found', reason: 'partner_not_found' });
    }
    const [row] = await this.db
      .insert(businessEntries)
      .values({ kind: input.kind, category: input.category, amountCents: input.amountCents, note: input.note || null, occurredOn: input.occurredOn, partnerId: input.partnerId ?? null, createdByAdminId: adminId })
      .returning();
    return row!;
  }

  /* ---------------- partners ---------------- */

  private async ownershipOfOthers(exceptId?: number) {
    // Partners whose earning period is over no longer hold a share.
    const [row] = await this.db.execute<{ total: string }>(
      sql`select coalesce(sum(ownership_bp), 0) as total from business_partners where active and (earnings_until is null or earnings_until >= ${localDay(this.config.REPORTS_TIMEZONE)}::date) ${exceptId ? sql`and id <> ${exceptId}` : sql``}`,
    );
    return n(row?.total);
  }

  /** The BetProStar account with this phone number (for linking a partner to their login). */
  async userIdForPhone(phoneText: string): Promise<number> {
    const phone = normalizePhone(phoneText, 'ZW');
    if (!phone) throw new BadRequestException({ message: 'Enter the partner’s account phone number, e.g. +263 77 123 4567', reason: 'invalid_phone' });
    const [u] = await this.db.select({ id: users.id }).from(users).where(eq(users.phone, phone.e164));
    if (!u) throw new BadRequestException({ message: `No BetProStar account uses ${phone.e164}. Ask the partner to register first.`, reason: 'account_not_found' });
    return u.id;
  }

  async savePartner(input: PartnerInput, id?: number) {
    if (input.active) {
      const others = await this.ownershipOfOthers(id);
      if (others + input.ownershipBp > 10_000)
        throw new BadRequestException({ message: `Partners can own at most 100% together: the others already own ${(others / 100).toFixed(2)}%`, reason: 'ownership_over_100' });
    }
    const values: Partial<typeof businessPartners.$inferInsert> = { name: input.name, ownershipBp: input.ownershipBp, note: input.note || null, active: input.active };
    if (input.userId !== undefined || input.accountPhone !== undefined) {
      const userId = input.userId !== undefined ? input.userId : input.accountPhone ? await this.userIdForPhone(input.accountPhone) : null;
      if (userId) {
        const [taken] = await this.db.select({ id: businessPartners.id }).from(businessPartners).where(eq(businessPartners.userId, userId));
        if (taken && taken.id !== id) throw new BadRequestException({ message: 'That account is already linked to another partner', reason: 'account_taken' });
      }
      values.userId = userId;
    }
    if (input.capitalReturnable !== undefined) values.capitalReturnable = input.capitalReturnable;
    if (input.maxDailyEarningsCents !== undefined) values.maxDailyEarningsCents = input.maxDailyEarningsCents;
    if (input.earningsStart) values.earningsStart = input.earningsStart;
    if (input.earningsUntil !== undefined) values.earningsUntil = input.earningsUntil || null;
    if (values.earningsStart && values.earningsUntil && values.earningsUntil < values.earningsStart)
      throw new BadRequestException({ message: 'The earning period must end after it starts', reason: 'bad_period' });
    if (input.packageId !== undefined) values.packageId = input.packageId;
    if (id) {
      const [row] = await this.db.update(businessPartners).set({ ...values, updatedAt: new Date() }).where(eq(businessPartners.id, id)).returning();
      if (!row) throw new NotFoundException({ message: 'Partner not found', reason: 'not_found' });
      return row;
    }
    const [row] = await this.db
      .insert(businessPartners)
      .values({ ...values, name: input.name, ownershipBp: input.ownershipBp, earningsStart: values.earningsStart ?? localDay(this.config.REPORTS_TIMEZONE) })
      .returning();
    return row!;
  }

  async removePartner(id: number) {
    const [row] = await this.db.delete(businessPartners).where(eq(businessPartners.id, id)).returning();
    if (!row) throw new NotFoundException({ message: 'Partner not found', reason: 'not_found' });
    return row;
  }

  /** Each partner's capital, share of the net profit (period and all time) and what was paid out to them. */
  private async partners(periodNetCents: number, allNetCents: number) {
    const list = await this.db
      .select({ p: businessPartners, phone: users.phone, packageName: partnerPackages.name })
      .from(businessPartners)
      .leftJoin(users, eq(users.id, businessPartners.userId))
      .leftJoin(partnerPackages, eq(partnerPackages.id, businessPartners.packageId))
      .orderBy(desc(businessPartners.active), asc(businessPartners.id));
    const earned = await this.db.execute<{ partner_id: number; total: string }>(sql`select partner_id, sum(earned_cents) as total from partner_earnings group by partner_id`);
    const earnedOf = (id: number) => n(earned.find((r) => Number(r.partner_id) === id)?.total);
    const sums = await this.db.execute<{ partner_id: number; kind: Kind; total: string }>(sql`
      select partner_id, kind, sum(amount_cents) as total from business_entries where partner_id is not null group by partner_id, kind`);
    const sum = (id: number, k: Kind) => n(sums.find((r) => Number(r.partner_id) === id && r.kind === k)?.total);
    const share = (net: number, bp: number) => Math.floor((Math.max(0, net) * bp) / 10_000);
    return list.map(({ p, phone, packageName }) => {
      const distributed = sum(p.id, 'distribution');
      const earnedCents = earnedOf(p.id);
      return {
        id: p.id,
        name: p.name,
        ownershipBp: p.ownershipBp,
        note: p.note,
        active: p.active,
        accountPhone: phone,
        packageId: p.packageId,
        packageName,
        capitalReturnable: p.capitalReturnable,
        maxDailyEarningsCents: p.maxDailyEarningsCents,
        earningsStart: p.earningsStart,
        earningsUntil: p.earningsUntil,
        // Their earning period is over: they earn nothing until they subscribe again.
        expired: Boolean(p.earningsUntil && p.earningsUntil < localDay(this.config.REPORTS_TIMEZONE)),
        investedCents: sum(p.id, 'investment'),
        capitalReturnedCents: sum(p.id, 'capital_return'),
        // Money of theirs still in the business.
        capitalCents: sum(p.id, 'investment') - sum(p.id, 'capital_return'),
        periodShareCents: share(periodNetCents, p.ownershipBp),
        allTimeShareCents: share(allNetCents, p.ownershipBp),
        // Earnings worked out month by month (loss carried forward, daily maximum applied).
        earnedCents,
        distributedCents: distributed,
        // Earnings not paid to them yet (never below 0).
        owedCents: Math.max(0, earnedCents - distributed),
      };
    });
  }

  async remove(id: number) {
    const [row] = await this.db.delete(businessEntries).where(eq(businessEntries.id, id)).returning();
    if (!row) throw new NotFoundException({ message: 'Entry not found', reason: 'not_found' });
    return row;
  }

  /** Totals (and per category) of each kind for local days fromDate..toDate (inclusive; null = no limit). */
  private async totals(fromDate: string | null, toDate: string | null) {
    const rows = await this.db.execute<{ kind: Kind; category: string; total: string; n: string }>(sql`
      select kind, category, sum(amount_cents) as total, count(*) as n from business_entries
      where occurred_on >= coalesce(${fromDate}::date, '-infinity'::date) and occurred_on <= coalesce(${toDate}::date, 'infinity'::date)
      group by kind, category order by sum(amount_cents) desc`);
    const of = (k: Kind) => rows.filter((r) => r.kind === k).map((r) => ({ category: r.category, totalCents: n(r.total), entries: n(r.n) }));
    const sum = (k: Kind) => of(k).reduce((a, r) => a + r.totalCents, 0);
    // The payment gateway's fee on deposits is a business cost too, worked out automatically.
    const bp = await gatewayFeeBp(this.db);
    const feesCents = await gatewayFeesCents(this.db, bp, { fromDay: fromDate ?? undefined, toDay: toDate ?? undefined, tz: this.config.REPORTS_TIMEZONE });
    const expensesByCategory = of('expense');
    if (feesCents > 0) expensesByCategory.push({ category: `Payment gateway fees (${bp / 100}%, automatic)`, totalCents: feesCents, entries: 0 });
    expensesByCategory.sort((a, b) => b.totalCents - a.totalCents);
    return {
      investedCents: sum('investment') - sum('capital_return'),
      expensesCents: sum('expense') + feesCents,
      gatewayFeesCents: feesCents,
      distributedCents: sum('distribution'),
      expensesByCategory,
      investmentByCategory: of('investment'),
    };
  }

  /**
   * Money in the bank: the latest amount the owner typed, plus what happened since then, day by day.
   * Added: players' deposits and money invested. Taken off: withdrawals sent to players, expenses
   * and payments to partners (profit shares and capital returned).
   */
  async bank() {
    const tz = this.config.REPORTS_TIMEZONE;
    const [check] = await this.db.select().from(bankChecks).orderBy(desc(bankChecks.createdAt), desc(bankChecks.id)).limit(1);
    const history = await this.db.select().from(bankChecks).orderBy(desc(bankChecks.createdAt), desc(bankChecks.id)).limit(10);
    if (!check) return { check: null, balanceCents: null, since: null, days: [], history: [] };
    const since = check.createdAt.toISOString();
    const { bp, since: feeSince } = await gatewayFeeSettings(this.db);
    const rows = await this.db.execute<{ day: string; deposits: string; withdrawals: string; expenses: string; fees: string; partners: string; invested: string }>(sql`
      with moves as (
        select (t.created_at at time zone ${tz})::date as day, e.amount_cents as deposits, 0::bigint as withdrawals, 0::bigint as expenses, 0::bigint as fees, 0::bigint as partners, 0::bigint as invested
          from ledger_entries e join ledger_transactions t on t.id = e.transaction_id join wallet_accounts w on w.id = e.account_id and w.kind = 'player'
          where t.kind = 'deposit' and t.created_at > ${since}::timestamptz
        union all
        select (decided_at at time zone ${tz})::date, 0, coalesce(sent_cents, amount_cents), 0, 0, 0, 0 from withdrawals where status = 'paid' and decided_at > ${since}::timestamptz
        union all
        select (paid_at at time zone ${tz})::date, 0, 0, 0, round(amount_cents * ${bp}::numeric / 10000)::bigint, 0, 0
          from payments where status = 'paid' and paid_at > ${since}::timestamptz and ${bp}::int > 0 and (paid_at at time zone ${tz})::date >= ${feeSince}::date
        union all
        select (created_at at time zone ${tz})::date, 0, 0,
          case when kind = 'expense' then amount_cents else 0 end,
          0,
          case when kind in ('distribution', 'capital_return') then amount_cents else 0 end,
          case when kind = 'investment' then amount_cents else 0 end
          from business_entries where created_at > ${since}::timestamptz
      )
      select day::text, sum(deposits) as deposits, sum(withdrawals) as withdrawals, sum(expenses) as expenses, sum(fees) as fees, sum(partners) as partners, sum(invested) as invested
      from moves group by day order by day`);
    let running = check.amountCents;
    const days = rows.map((r) => {
      const d = { day: r.day, depositsCents: n(r.deposits), investedCents: n(r.invested), withdrawalsCents: n(r.withdrawals), expensesCents: n(r.expenses), gatewayFeesCents: n(r.fees), partnersCents: n(r.partners) };
      const change = d.depositsCents + d.investedCents - d.withdrawalsCents - d.expensesCents - d.gatewayFeesCents - d.partnersCents;
      running += change;
      return { ...d, changeCents: change, balanceCents: running };
    });
    const total = (k: 'depositsCents' | 'investedCents' | 'withdrawalsCents' | 'expensesCents' | 'gatewayFeesCents' | 'partnersCents') => days.reduce((a, d) => a + d[k], 0);
    const profit = await this.analytics.report(check.createdAt, null);
    // Part of that money belongs to players (their balances, withdrawals waiting) and to agents and
    // workers (locked pay): it changes with every bet, win and casino round.
    const [owed] = await this.db.execute<Record<string, string>>(sql`
      select
        coalesce((select sum(balance_cents) from wallet_accounts where kind = 'player' and balance_cents > 0), 0) as players,
        coalesce((select sum(balance_cents) from wallet_accounts where kind = 'withdrawals_pending'), 0) as pending,
        greatest(0, coalesce((select sum(amount_cents) from agent_commissions where status = 'earned'), 0) + coalesce((select sum(amount_cents) from agent_adjustments), 0) - coalesce((select sum(amount_cents) from agent_payouts), 0)) as agents,
        coalesce((select sum(amount_cents) from worker_earnings where released_at is null), 0) as workers`);
    const owedCents = n(owed!.players) + n(owed!.pending) + n(owed!.agents) + n(owed!.workers);
    return {
      check: { id: check.id, amountCents: check.amountCents, note: check.note, at: since },
      balanceCents: running,
      owed: { playersCents: n(owed!.players), pendingWithdrawalsCents: n(owed!.pending), agentsCents: n(owed!.agents), workersCents: n(owed!.workers), totalCents: owedCents },
      /** The business's own money: what is in the business minus what belongs to players, agents and workers. */
      ownCents: running - owedCents,
      since: {
        depositsCents: total('depositsCents'),
        investedCents: total('investedCents'),
        withdrawalsCents: total('withdrawalsCents'),
        expensesCents: total('expensesCents'),
        gatewayFeesCents: total('gatewayFeesCents'),
        gatewayFeeBp: bp,
        partnersCents: total('partnersCents'),
        siteProfitCents: profit.profit.siteProfitCents,
      },
      days: days.reverse().slice(0, 120),
      history: history.map((h) => ({ id: h.id, amountCents: h.amountCents, note: h.note, at: h.createdAt.toISOString() })),
    };
  }

  /** The owner types what is in the bank now: it becomes the new starting point. */
  async setBank(amountCents: number, note: string | undefined, adminId: number) {
    const [row] = await this.db.insert(bankChecks).values({ amountCents, note: note || null, adminId }).returning();
    return row!;
  }

  /**
   * The business's cash, all time: money that came in (capital invested by the owner and partners,
   * players' deposits) minus money that went out (players' withdrawals, expenses, payments to
   * partners). Withdrawals and expenses are taken off automatically.
   */
  async cash() {
    const tz = this.config.REPORTS_TIMEZONE;
    const t = resolvePeriod({ preset: 'today' }, tz);
    const [all, today, books] = await Promise.all([this.analytics.report(null, null), this.analytics.report(t.from, t.to), this.totals(null, null)]);
    const [inv] = await this.db.execute<{ partners: string; owner: string }>(sql`
      select
        coalesce(sum(case when kind = 'investment' and partner_id is not null then amount_cents when kind = 'capital_return' and partner_id is not null then -amount_cents else 0 end), 0) as partners,
        coalesce(sum(case when kind = 'investment' and partner_id is null then amount_cents when kind = 'capital_return' and partner_id is null then -amount_cents else 0 end), 0) as owner
      from business_entries`);
    const partnersInvestedCents = n(inv!.partners);
    const ownerInvestedCents = n(inv!.owner);
    const depositsCents = all.money.depositsCents;
    // Withdrawals actually sent to players (approved); ones still waiting are listed apart.
    const [wd] = await this.db.execute<{ paid: string; pending: string }>(sql`
      select coalesce(sum(coalesce(sent_cents, amount_cents)) filter (where status = 'paid'), 0) as paid, coalesce(sum(amount_cents) filter (where status = 'pending'), 0) as pending from withdrawals`);
    const withdrawalsCents = n(wd!.paid);
    const pendingWithdrawalsCents = n(wd!.pending);
    const cashInCents = partnersInvestedCents + ownerInvestedCents + depositsCents;
    const cashOutCents = withdrawalsCents + books.expensesCents + books.distributedCents;
    return {
      partnersInvestedCents,
      ownerInvestedCents,
      depositsCents,
      cashInCents,
      withdrawalsCents,
      pendingWithdrawalsCents,
      expensesCents: books.expensesCents,
      gatewayFeesCents: books.gatewayFeesCents,
      gatewayFeeBp: await gatewayFeeBp(this.db),
      paidToPartnersCents: books.distributedCents,
      cashOutCents,
      /** Cash the business should hold now: cash in minus withdrawals, expenses and partner payments. */
      cashCents: cashInCents - cashOutCents,
      siteProfitTodayCents: today.profit.siteProfitCents,
      siteProfitAllTimeCents: all.profit.siteProfitCents,
      /** Site profit after expenses (all time). */
      netProfitCents: all.profit.siteProfitCents - books.expensesCents,
    };
  }

  async report(p: { from: Date | null; to: Date | null; fromDate: string | null; toDate: string | null }) {
    const [period, allTime, inPeriod, ever] = await Promise.all([
      this.analytics.report(p.from, p.to),
      p.from || p.to ? this.analytics.report(null, null) : null,
      this.totals(p.fromDate, p.toDate),
      p.fromDate || p.toDate ? this.totals(null, null) : null,
    ]);
    const all = allTime ?? period;
    const allBooks = ever ?? inPeriod;
    const netAll = all.profit.siteProfitCents - allBooks.expensesCents;
    const entries = await this.db
      .select()
      .from(businessEntries)
      .where(and(p.fromDate ? sql`${businessEntries.occurredOn} >= ${p.fromDate}` : undefined, p.toDate ? sql`${businessEntries.occurredOn} <= ${p.toDate}` : undefined))
      .orderBy(desc(businessEntries.occurredOn), desc(businessEntries.id))
      .limit(200);
    return {
      period: {
        bettingProfitCents: period.profit.siteProfitCents,
        expensesCents: inPeriod.expensesCents,
        netProfitCents: period.profit.siteProfitCents - inPeriod.expensesCents,
        investedCents: inPeriod.investedCents,
        distributedCents: inPeriod.distributedCents,
        expensesByCategory: inPeriod.expensesByCategory,
        investmentByCategory: inPeriod.investmentByCategory,
      },
      allTime: {
        bettingProfitCents: all.profit.siteProfitCents,
        expensesCents: allBooks.expensesCents,
        netProfitCents: netAll,
        investedCents: allBooks.investedCents,
        // How much of the money invested the business has earned back (net profit ÷ invested).
        paidBackBp: allBooks.investedCents > 0 ? Math.round((netAll / allBooks.investedCents) * 10_000) : null,
        // Invested money plus net profit so far: what the business is "worth" in cash terms.
        positionCents: allBooks.investedCents + netAll,
        distributedCents: allBooks.distributedCents,
        // Cash the business keeps: invested + net profit − profit paid out to partners.
        retainedCents: allBooks.investedCents + netAll - allBooks.distributedCents,
      },
      partners: await this.partners(period.profit.siteProfitCents - inPeriod.expensesCents, netAll),
      entries: entries.map((e) => ({ id: e.id, kind: e.kind, category: e.category, amountCents: e.amountCents, note: e.note, occurredOn: e.occurredOn, partnerId: e.partnerId, createdAt: e.createdAt.toISOString() })),
    };
  }
}

const query = z.object({ period: z.enum(PERIOD_PRESETS).default('this_month'), from: z.string().optional(), to: z.string().optional() });
const entrySchema = z.object({
  kind: z.enum(['investment', 'expense', 'distribution']),
  category: z.string().trim().min(2).max(40),
  amountCents: z.number().int().min(1).max(100_000_000_000),
  note: z.string().trim().max(300).optional(),
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  partnerId: z.number().int().positive().optional(),
});
const partnerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  ownershipPercent: z.number().min(0.01).max(100).multipleOf(0.01),
  note: z.string().trim().max(300).optional(),
  active: z.boolean().default(true),
  accountPhone: z.string().trim().max(30).optional(),
  capitalReturnable: z.boolean().optional(),
  maxDailyEarningsCents: z.number().int().min(1).max(100_000_000).nullable().optional(),
  earningsStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  earningsUntil: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional(),
  packageId: z.number().int().positive().nullable().optional(),
});
const partnerInput = (v: z.infer<typeof partnerSchema>): PartnerInput => ({
  name: v.name,
  ownershipBp: Math.round(v.ownershipPercent * 100),
  note: v.note,
  active: v.active,
  accountPhone: v.accountPhone,
  capitalReturnable: v.capitalReturnable,
  maxDailyEarningsCents: v.maxDailyEarningsCents,
  earningsStart: v.earningsStart,
  earningsUntil: v.earningsUntil,
  packageId: v.packageId,
});

/** Business finance: only the owner sees and changes it. */
@Controller('admin/finance')
@UseGuards(AdminGuard)
@Roles('owner')
export class AdminFinanceController {
  constructor(
    @Inject(FinanceService) private readonly finance: FinanceService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('cash')
  cash() {
    return this.finance.cash();
  }

  @Get('gateway-fee')
  async gatewayFee() {
    const s = await gatewayFeeSettings(this.finance.database);
    return { percent: s.bp / 100, since: s.since };
  }

  @Put('gateway-fee')
  async setGatewayFee(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ percent: z.number().min(0).max(20).multipleOf(0.01), since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), body);
    const bp = Math.round(v.percent * 100);
    const since = v.since ?? (await gatewayFeeSettings(this.finance.database)).since;
    const value = { bp, since };
    await this.finance.database
      .insert(appSettings)
      .values({ key: GATEWAY_FEE_KEY, value, updatedByAdminId: admin.id })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByAdminId: admin.id, updatedAt: new Date() } });
    await this.audit.record({ adminId: admin.id, action: 'finance.gateway_fee', entity: 'settings', entityId: 0, details: v, ip });
    return { percent: bp / 100, since };
  }

  @Get('bank')
  bank() {
    return this.finance.bank();
  }

  @Post('bank')
  @HttpCode(201)
  async setBank(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ amountCents: z.number().int().min(0).max(100_000_000_000), note: z.string().trim().max(300).optional() }), body);
    const row = await this.finance.setBank(v.amountCents, v.note, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'finance.bank_set', entity: 'bank_check', entityId: row.id, details: v, ip });
    return this.finance.bank();
  }

  @Get()
  async report(@Query() q: Record<string, unknown>) {
    const v = parse(query, q);
    let p;
    try {
      p = resolvePeriod({ preset: v.period, from: v.from, to: v.to }, this.config.REPORTS_TIMEZONE);
    } catch (err) {
      if (err instanceof PeriodError) throw new BadRequestException({ message: err.message, reason: 'invalid_period' });
      throw err;
    }
    return { ...(await this.finance.report(p)), range: { preset: p.preset, fromDate: p.fromDate, toDate: p.toDate, timeZone: this.config.REPORTS_TIMEZONE } };
  }

  @Post('entries')
  @HttpCode(201)
  async add(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(entrySchema, body);
    if (new Date(`${v.occurredOn}T00:00:00Z`).getTime() > Date.now() + 2 * 86_400_000) throw new BadRequestException({ message: 'The date cannot be in the future', reason: 'future_date' });
    const row = await this.finance.add(v, admin.id);
    await this.audit.record({ adminId: admin.id, action: `finance.${v.kind}_add`, entity: 'business_entry', entityId: row.id, details: v, ip });
    return row;
  }

  @Post('partners')
  @HttpCode(201)
  async addPartner(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(partnerSchema, body);
    const row = await this.finance.savePartner(partnerInput(v));
    await this.audit.record({ adminId: admin.id, action: 'finance.partner_add', entity: 'business_partner', entityId: row.id, details: v, ip });
    return row;
  }

  @Patch('partners/:id')
  async editPartner(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(partnerSchema, body);
    const row = await this.finance.savePartner(partnerInput(v), id);
    await this.audit.record({ adminId: admin.id, action: 'finance.partner_edit', entity: 'business_partner', entityId: id, details: v, ip });
    return row;
  }

  @Delete('partners/:id')
  async removePartner(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const row = await this.finance.removePartner(id);
    await this.audit.record({ adminId: admin.id, action: 'finance.partner_delete', entity: 'business_partner', entityId: id, details: { name: row.name, ownershipBp: row.ownershipBp }, ip });
    return { ok: true };
  }

  @Delete('entries/:id')
  async remove(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const row = await this.finance.remove(id);
    await this.audit.record({ adminId: admin.id, action: `finance.${row.kind}_delete`, entity: 'business_entry', entityId: id, details: { category: row.category, amountCents: row.amountCents, occurredOn: row.occurredOn, note: row.note }, ip });
    return { ok: true };
  }
}

@Module({
  imports: [AdminModule, AnalyticsModule],
  controllers: [AdminFinanceController],
  providers: [FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}

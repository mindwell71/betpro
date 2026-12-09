import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { and, businessEntries, desc, eq, sql, type DbHandle } from '@betpro/db';
import { PERIOD_PRESETS, PeriodError, resolvePeriod } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { AnalyticsModule, AnalyticsService } from '../analytics/analytics.module';

type Kind = 'investment' | 'expense';
const n = (v: unknown) => Number(v ?? 0);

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
  ) {}

  private get db() {
    return this.handle.db;
  }

  async add(input: { kind: Kind; category: string; amountCents: number; note?: string; occurredOn: string }, adminId: number) {
    const [row] = await this.db
      .insert(businessEntries)
      .values({ kind: input.kind, category: input.category, amountCents: input.amountCents, note: input.note || null, occurredOn: input.occurredOn, createdByAdminId: adminId })
      .returning();
    return row!;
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
    return { investedCents: sum('investment'), expensesCents: sum('expense'), expensesByCategory: of('expense'), investmentByCategory: of('investment') };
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
      },
      entries: entries.map((e) => ({ id: e.id, kind: e.kind, category: e.category, amountCents: e.amountCents, note: e.note, occurredOn: e.occurredOn, createdAt: e.createdAt.toISOString() })),
    };
  }
}

const query = z.object({ period: z.enum(PERIOD_PRESETS).default('this_month'), from: z.string().optional(), to: z.string().optional() });
const entrySchema = z.object({
  kind: z.enum(['investment', 'expense']),
  category: z.string().trim().min(2).max(40),
  amountCents: z.number().int().min(1).max(100_000_000_000),
  note: z.string().trim().max(300).optional(),
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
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
})
export class FinanceModule {}

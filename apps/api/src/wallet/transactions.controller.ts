import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { sql, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { parse } from '../common/validation';
import { AdminGuard } from '../admin/admin.guard';
import { APP_CONFIG, type AppConfig } from '../config';

const KINDS = ['deposit', 'withdrawal', 'stake', 'payout', 'refund', 'adjustment', 'bonus', 'cashout', 'bonus_stake', 'bonus_refund', 'bonus_expired', 'correction', 'agent_payout', 'casino_bet', 'casino_win', 'casino_refund', 'worker_salary'] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * Every money movement on players' balances (main and bonus), newest first: deposits, withdrawals,
 * bets, wins, cash-outs, refunds, casino, bonuses, agent and worker pay, staff adjustments.
 */
@Controller('admin/transactions')
@UseGuards(AdminGuard)
export class AdminTransactionsController {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  async list(@Query() q: Record<string, unknown>) {
    const v = parse(
      z.object({
        kind: z.enum(KINDS).optional(),
        search: z.string().trim().max(60).optional(),
        from: day.optional(),
        to: day.optional(),
        page: z.coerce.number().int().min(1).max(100_000).default(1),
        pageSize: z.coerce.number().int().min(1).max(200).default(50),
      }),
      q,
    );
    const tz = this.config.REPORTS_TIMEZONE;
    // "0771…" and "+263 771…" both find +263771…: compare without the leading 0.
    const digits = (v.search?.replace(/\D/g, '') ?? '').replace(/^0/, '');
    const where = sql`w.kind in ('player', 'player_bonus')
      ${v.kind ? sql`and t.kind = ${v.kind}` : sql``}
      ${v.from ? sql`and (e.created_at at time zone ${tz})::date >= ${v.from}::date` : sql``}
      ${v.to ? sql`and (e.created_at at time zone ${tz})::date <= ${v.to}::date` : sql``}
      ${
        v.search
          ? sql`and (u.full_name ilike ${`%${v.search}%`} or t.reference ilike ${`%${v.search}%`} or t.description ilike ${`%${v.search}%`}
              ${digits.length >= 3 ? sql`or u.phone like ${`%${digits}%`}` : sql``}
              ${/^\d{1,9}$/.test(v.search) ? sql`or u.id = ${Number(v.search)}` : sql``})`
          : sql``
      }`;
    const from = sql`from ledger_entries e
      join ledger_transactions t on t.id = e.transaction_id
      join wallet_accounts w on w.id = e.account_id
      left join users u on u.id = w.user_id
      where ${where}`;
    const [rows, [tot]] = await Promise.all([
      this.handle.db.execute<Record<string, unknown>>(sql`
        select e.id, e.amount_cents, e.balance_after_cents, e.created_at, t.kind, t.reference, t.description, w.kind as account, u.id as user_id, u.full_name, u.phone
        ${from} order by e.id desc limit ${v.pageSize} offset ${(v.page - 1) * v.pageSize}`),
      this.handle.db.execute<{ n: string; money_in: string; money_out: string }>(sql`
        select count(*) as n, coalesce(sum(e.amount_cents) filter (where e.amount_cents > 0), 0) as money_in, coalesce(-sum(e.amount_cents) filter (where e.amount_cents < 0), 0) as money_out ${from}`),
    ]);
    return {
      data: rows.map((r) => ({
        id: Number(r.id),
        amountCents: Number(r.amount_cents),
        balanceAfterCents: Number(r.balance_after_cents),
        createdAt: new Date(String(r.created_at)).toISOString(),
        kind: String(r.kind),
        reference: r.reference as string | null,
        description: r.description as string | null,
        account: r.account === 'player_bonus' ? 'bonus' : 'main',
        player: r.user_id ? { id: Number(r.user_id), name: (r.full_name as string | null) ?? null, phone: String(r.phone ?? '') } : null,
      })),
      total: Number(tot?.n ?? 0),
      // Over everything that matches the filters (all pages).
      inCents: Number(tot?.money_in ?? 0),
      outCents: Number(tot?.money_out ?? 0),
      page: v.page,
      pageSize: v.pageSize,
    };
  }
}

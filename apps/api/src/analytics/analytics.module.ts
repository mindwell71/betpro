import { BadRequestException, Controller, Get, Inject, Injectable, Module, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { sql, type DbHandle } from '@betpro/db';
import { PERIOD_PRESETS, PeriodError, resolvePeriod } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard } from '../admin/admin.guard';

const n = (v: unknown) => Number(v ?? 0);

/**
 * Business analytics for the admin panel. Money figures come from the double-entry ledger,
 * counting movements on player wallets inside the period, so they always match the wallets:
 *
 *   sportsbook profit = stakes − refunds − (payouts − company commission) − cash outs
 *   site profit       = sportsbook profit + casino profit − cash bonuses − agent commission − net manual credits
 *
 * Free bets cost nothing when placed; their winnings are paid out like any other payout, so they
 * are already inside the sportsbook figure (and shown separately for reference).
 */
@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async report(from: Date | null, to: Date | null) {
    const f = from?.toISOString() ?? null;
    const t = to?.toISOString() ?? null;
    const tz = this.config.REPORTS_TIMEZONE;
    const between = (col: ReturnType<typeof sql.raw>) =>
      sql`(${col} >= coalesce(${f}::timestamptz, '-infinity'::timestamptz) and ${col} < coalesce(${t}::timestamptz, 'infinity'::timestamptz))`;
    const tCreated = sql.raw('t.created_at');

    const [money] = await this.handle.db.execute<Record<string, string>>(sql`
      select
        coalesce(sum(e.amount_cents) filter (where t.kind = 'deposit'), 0) as deposits,
        count(*) filter (where t.kind = 'deposit') as deposit_count,
        count(distinct w.user_id) filter (where t.kind = 'deposit') as depositors,
        coalesce(-sum(e.amount_cents) filter (where t.kind = 'withdrawal'), 0) as withdrawals,
        count(*) filter (where t.kind = 'withdrawal') as withdrawal_count,
        coalesce(-sum(e.amount_cents) filter (where t.kind = 'stake'), 0) as stakes,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'payout'), 0) as payouts,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'cashout'), 0) as cashouts,
        coalesce(-sum(e.amount_cents) filter (where t.kind = 'commission'), 0) as house_commission,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'refund'), 0) as refunds,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'bonus'), 0) as bonuses,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'adjustment'), 0) as adjustments
      from ledger_entries e
      join ledger_transactions t on t.id = e.transaction_id
      join wallet_accounts w on w.id = e.account_id and w.kind = 'player'
      where ${between(tCreated)}`);

    const [tix] = await this.handle.db.execute<Record<string, string>>(sql`
      select
        count(*) as placed,
        count(*) filter (where k.free_bet_id is null and not k.bonus_stake) as real_money,
        count(*) filter (where k.bonus_stake) as bonus_tickets,
        count(*) filter (where k.free_bet_id is not null) as free_bet_tickets,
        count(*) filter (where k.status = 'open') as open,
        count(*) filter (where k.status = 'won') as won,
        count(*) filter (where k.status = 'lost') as lost,
        count(*) filter (where k.status = 'void') as voided,
        count(distinct k.user_id) as bettors,
        coalesce(avg(k.stake_cents) filter (where k.free_bet_id is null and not k.bonus_stake and k.status <> 'void'), 0) as avg_stake,
        count(*) filter (where (select count(*) from ticket_selections s where s.ticket_id = k.id) > 1) as multiples,
        coalesce(max(k.payout_cents), 0) as biggest_payout
      from tickets k where ${between(sql.raw('k.placed_at'))}`);

    const [fb] = await this.handle.db.execute<Record<string, string>>(sql`
      select coalesce(sum(k.payout_cents), 0) as free_bet_winnings from tickets k
      where k.free_bet_id is not null and k.status = 'won' and ${between(sql.raw('k.settled_at'))}`);
    const [fbGiven] = await this.handle.db.execute<Record<string, string>>(sql`
      select count(*) as n, coalesce(sum(amount_cents), 0) as cents from free_bets f where ${between(sql.raw('f.created_at'))}`);

    const [agentsRow] = await this.handle.db.execute<Record<string, string>>(sql`
      select coalesce(sum(amount_cents), 0) as total,
        coalesce(sum(amount_cents) filter (where kind = 'first_deposit'), 0) as first_deposit,
        coalesce(sum(amount_cents) filter (where kind = 'ticket_stake'), 0) as tickets,
        coalesce(sum(amount_cents) filter (where kind = 'competition_bonus'), 0) as competitions
      from agent_commissions c where c.status = 'earned' and ${between(sql.raw('c.created_at'))}`);

    const [players] = await this.handle.db.execute<Record<string, string>>(sql`
      select
        (select count(*) from users u where u.phone_verified_at is not null and ${between(sql.raw('u.phone_verified_at'))}) as new_players,
        (select count(*) from users u where u.referred_by_agent_id is not null and u.phone_verified_at is not null and ${between(sql.raw('u.phone_verified_at'))}) as via_agents,
        (select count(*) from users u where u.phone_verified_at is not null) as total_players,
        (select count(*) from (
          select w.user_id, min(t.created_at) as first_at from ledger_entries e
          join ledger_transactions t on t.id = e.transaction_id
          join wallet_accounts w on w.id = e.account_id and w.kind = 'player'
          where t.kind = 'deposit' and e.amount_cents > 0 group by w.user_id
        ) d where ${between(sql.raw('d.first_at'))}) as first_depositors,
        (select coalesce(sum(balance_cents), 0) from wallet_accounts where kind = 'player') as balances_now,
        (select count(*) from wallet_accounts where kind = 'player' and balance_cents > 0) as funded_wallets`);

    // Bonus account: bonus money given (not real money until a bonus ticket wins), and what is still unused.
    const [bonusRow] = await this.handle.db.execute<Record<string, string>>(sql`
      select
        coalesce(sum(e.amount_cents) filter (where t.kind = 'bonus' and ${between(tCreated)}), 0) as given,
        (select coalesce(sum(balance_cents), 0) from wallet_accounts where kind = 'player_bonus') as unused
      from ledger_entries e
      join ledger_transactions t on t.id = e.transaction_id
      join wallet_accounts w on w.id = e.account_id and w.kind = 'player_bonus'`);

    // Daily (or monthly, for long periods) series for the chart.
    const spanDays = from && to ? (to.getTime() - from.getTime()) / 86_400_000 : Infinity;
    const unit = spanDays <= 62 ? 'day' : 'month';
    const series = await this.handle.db.execute<Record<string, string>>(sql`
      select to_char(date_trunc(${unit}, t.created_at at time zone ${tz}), ${unit === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM'}) as bucket,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'deposit'), 0) as deposits,
        coalesce(-sum(e.amount_cents) filter (where t.kind = 'withdrawal'), 0) as withdrawals,
        coalesce(-sum(e.amount_cents) filter (where t.kind in ('stake', 'payout', 'commission', 'refund', 'cashout')), 0) as sportsbook
      from ledger_entries e
      join ledger_transactions t on t.id = e.transaction_id
      join wallet_accounts w on w.id = e.account_id and w.kind = 'player'
      where ${between(tCreated)}
      group by 1 order by 1`);

    const stakes = n(money!.stakes);
    const payouts = n(money!.payouts);
    // Old tickets (from before BetProStar stopped taking a share of winnings) had a 'commission'
    // entry taken back from the player; count only what the player actually kept.
    const houseCommission = n(money!.house_commission);
    const refunds = n(money!.refunds);
    const cashouts = n(money!.cashouts);
    // Cash outs are money paid back to players, like winnings.
    const sportsbookProfit = stakes - refunds - (payouts - houseCommission) - cashouts;
    const casinoProfit = 0;
    const bonuses = n(money!.bonuses);
    const agentCommission = n(agentsRow!.total);
    const adjustments = n(money!.adjustments);
    const deposits = n(money!.deposits);
    const withdrawals = n(money!.withdrawals);
    const settled = n(tix!.won) + n(tix!.lost);

    return {
      money: {
        depositsCents: deposits,
        depositCount: n(money!.deposit_count),
        depositors: n(money!.depositors),
        withdrawalsCents: withdrawals,
        withdrawalCount: n(money!.withdrawal_count),
        netDepositsCents: deposits - withdrawals,
        averageDepositCents: n(money!.deposit_count) ? Math.round(deposits / n(money!.deposit_count)) : 0,
      },
      profit: {
        siteProfitCents: sportsbookProfit + casinoProfit - bonuses - agentCommission - adjustments,
        sportsbookProfitCents: sportsbookProfit,
        casinoProfitCents: casinoProfit,
        casinoAvailable: false,
        bonusesCents: bonuses,
        agentCommissionCents: agentCommission,
        adjustmentsCents: adjustments,
      },
      sportsbook: {
        stakesCents: stakes,
        payoutsCents: payouts - houseCommission,
        refundsCents: refunds,
        paidToPlayersCents: payouts - houseCommission + cashouts,
        cashoutsCents: cashouts,
        marginBp: stakes - refunds > 0 ? Math.round((sportsbookProfit / (stakes - refunds)) * 10_000) : 0,
        freeBetWinningsCents: n(fb!.free_bet_winnings),
      },
      tickets: {
        placed: n(tix!.placed),
        realMoney: n(tix!.real_money),
        freeBet: n(tix!.free_bet_tickets),
        bonus: n(tix!.bonus_tickets),
        singles: n(tix!.placed) - n(tix!.multiples),
        multiples: n(tix!.multiples),
        open: n(tix!.open),
        won: n(tix!.won),
        lost: n(tix!.lost),
        voided: n(tix!.voided),
        winRateBp: settled ? Math.round((n(tix!.won) / settled) * 10_000) : 0,
        averageStakeCents: Math.round(n(tix!.avg_stake)),
        biggestPayoutCents: n(tix!.biggest_payout),
        bettors: n(tix!.bettors),
      },
      promotions: { cashBonusesCents: bonuses, bonusAccountGivenCents: n(bonusRow!.given), bonusAccountUnusedCents: n(bonusRow!.unused), freeBetsGiven: n(fbGiven!.n), freeBetsGivenCents: n(fbGiven!.cents), freeBetWinningsCents: n(fb!.free_bet_winnings) },
      agents: { totalCents: agentCommission, firstDepositCents: n(agentsRow!.first_deposit), ticketsCents: n(agentsRow!.tickets), competitionsCents: n(agentsRow!.competitions) },
      players: {
        newPlayers: n(players!.new_players),
        viaAgents: n(players!.via_agents),
        totalPlayers: n(players!.total_players),
        firstDepositors: n(players!.first_depositors),
        activeBettors: n(tix!.bettors),
        balancesNowCents: n(players!.balances_now),
        fundedWallets: n(players!.funded_wallets),
      },
      series: { unit, rows: series.map((r) => ({ bucket: r.bucket, depositsCents: n(r.deposits), withdrawalsCents: n(r.withdrawals), sportsbookProfitCents: n(r.sportsbook) })) },
    };
  }
}

const query = z.object({ period: z.enum(PERIOD_PRESETS).default('today'), from: z.string().optional(), to: z.string().optional() });

@Controller('admin/analytics')
@UseGuards(AdminGuard)
export class AdminAnalyticsController {
  constructor(
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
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
    const r = await this.analytics.report(p.from, p.to);
    return { ...r, period: { preset: p.preset, fromDate: p.fromDate, toDate: p.toDate, timeZone: this.config.REPORTS_TIMEZONE } };
  }
}

@Module({
  imports: [AdminModule],
  controllers: [AdminAnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}

import { BadRequestException, Controller, Get, Inject, Injectable, Module, Query, UseGuards } from '@nestjs/common';
import { gatewayFeeSettings, gatewayFeesCents } from '../finance/gateway-fees';
import { CasinoModule } from '../casino/casino.module';
import { CasinoService } from '../casino/casino.service';
import { z } from 'zod';
import { sql, type DbHandle } from '@betpro/db';
import { PERIOD_PRESETS, PeriodError, resolvePeriod } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';

/** A ledger transaction that pays out a bonus or free-bet ticket (reference "payout:ticket:<id>[:vN]"). */
const PROMO_TICKET = sql.raw(
  `(t.reference like 'payout:ticket:%' and exists (select 1 from tickets pk where pk.id = split_part(t.reference, ':', 3)::bigint and (pk.bonus_stake or pk.free_bet_id is not null)))`,
);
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
    @Inject(CasinoService) private readonly casino: CasinoService,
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
        coalesce(sum(e.amount_cents) filter (where t.kind = 'payout' and not ${PROMO_TICKET}), 0) as payouts,
        -- Winnings of bonus and free-bet tickets: a promotion cost, kept apart from real-money betting.
        coalesce(sum(e.amount_cents) filter (where t.kind = 'payout' and ${PROMO_TICKET}), 0) as promo_payouts,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'cashout'), 0) as cashouts,
        coalesce(-sum(e.amount_cents) filter (where t.kind = 'commission'), 0) as house_commission,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'refund'), 0) as refunds,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'bonus'), 0) as bonuses,
        coalesce(sum(e.amount_cents) filter (where t.kind = 'adjustment'), 0) as adjustments,
        coalesce(-sum(e.amount_cents) filter (where t.kind::text in ('casino_bet', 'casino_win', 'casino_refund')), 0) as casino,
        coalesce(-sum(e.amount_cents) filter (where t.kind::text = 'casino_bet'), 0) as casino_bets,
        coalesce(sum(e.amount_cents) filter (where t.kind::text = 'casino_win'), 0) as casino_wins,
        coalesce(sum(e.amount_cents) filter (where t.kind::text = 'casino_refund'), 0) as casino_refunds,
        count(distinct w.user_id) filter (where t.kind::text = 'casino_bet') as casino_players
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
        coalesce(-sum(e.amount_cents) filter (where t.kind in ('stake', 'payout', 'commission', 'refund', 'cashout') and not ${PROMO_TICKET}), 0) as sportsbook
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
    // Casino: bets taken minus wins and refunds paid (each from the player's main balance).
    const casinoProfit = n(money!.casino);
    const bonuses = n(money!.bonuses);
    const promoWinnings = n(money!.promo_payouts);
    const agentCommission = n(agentsRow!.total);
    const adjustments = n(money!.adjustments);
    const deposits = n(money!.deposits);
    const feeSettings = await gatewayFeeSettings(this.handle.db);
    const gatewayFees = await gatewayFeesCents(this.handle.db, feeSettings.bp, { from, to, tz });
    const withdrawals = n(money!.withdrawals);
    const settled = n(tix!.won) + n(tix!.lost);

    return {
      money: {
        depositsCents: deposits,
        // The payment gateway keeps a share of each deposit made through it (from the day it is counted).
        gatewayFeesCents: gatewayFees,
        gatewayFeeBp: feeSettings.bp,
        /** Deposits after the gateway fee: what actually reaches the business (matches the gateway). */
        depositsAfterFeesCents: deposits - gatewayFees,
        depositCount: n(money!.deposit_count),
        depositors: n(money!.depositors),
        withdrawalsCents: withdrawals,
        withdrawalCount: n(money!.withdrawal_count),
        netDepositsCents: deposits - withdrawals,
        averageDepositCents: n(money!.deposit_count) ? Math.round(deposits / n(money!.deposit_count)) : 0,
      },
      profit: {
        // Real-money betting and casino, minus promotions (bonus money moved to the main balance and
        // winnings of bonus/free-bet tickets), agent commission and staff adjustments.
        siteProfitCents: sportsbookProfit + casinoProfit - bonuses - promoWinnings - agentCommission - adjustments,
        promoWinningsCents: promoWinnings,
        sportsbookProfitCents: sportsbookProfit,
        casinoProfitCents: casinoProfit,
        casinoAvailable: this.casino.status().available,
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
      // Casino games: money staked (bets), won and refunded, through players' main balance.
      casino: {
        stakesCents: n(money!.casino_bets),
        winsCents: n(money!.casino_wins),
        refundsCents: n(money!.casino_refunds),
        players: n(money!.casino_players),
      },
      /** Everything staked: sports tickets and casino bets, minus refunds of each. */
      totalStakesCents: stakes - refunds + n(money!.casino_bets) - n(money!.casino_refunds),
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
      promotions: { bonusTicketWinningsCents: promoWinnings, cashBonusesCents: bonuses, bonusAccountGivenCents: n(bonusRow!.given), bonusAccountUnusedCents: n(bonusRow!.unused), freeBetsGiven: n(fbGiven!.n), freeBetsGivenCents: n(fbGiven!.cents), freeBetWinningsCents: n(fb!.free_bet_winnings) },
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

/** Everything the dashboard needs that the period report does not: risk, money held for players, big wins. */
@Injectable()
export class DashboardService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async overview() {
    const db = this.handle.db;
    const tz = this.config.REPORTS_TIMEZONE;
    const [open] = await db.execute<Record<string, string>>(sql`
      select
        count(*) as tickets,
        coalesce(sum(stake_cents) filter (where free_bet_id is null and not bonus_stake), 0) as stakes,
        coalesce(sum(potential_payout_cents), 0) as liability,
        coalesce(max(potential_payout_cents), 0) as biggest,
        (select count(*) from zoom_bets where status = 'open') as zoom_bets,
        (select coalesce(sum(stake_cents), 0) from zoom_bets where status = 'open') as zoom_stakes,
        (select coalesce(sum(potential_payout_cents), 0) from zoom_bets where status = 'open') as zoom_liability
      from tickets where status = 'open'`);
    const topTickets = await db.execute<Record<string, unknown>>(sql`
      select t.id, t.user_id, u.full_name, u.phone, t.stake_cents, t.total_odds_milli, t.potential_payout_cents, t.placed_at,
        t.free_bet_id is not null as free_bet, t.bonus_stake,
        (select count(*) from ticket_selections s where s.ticket_id = t.id) as legs
      from tickets t join users u on u.id = t.user_id
      where t.status = 'open'
      order by t.potential_payout_cents desc limit 5`);
    const topMatches = await db.execute<Record<string, unknown>>(sql`
      select e.id, h.name as home, a.name as away, e.status, e.starts_at,
        count(distinct t.id) as tickets,
        coalesce(sum(t.stake_cents) filter (where t.free_bet_id is null and not t.bonus_stake), 0) as stakes,
        coalesce(sum(t.potential_payout_cents), 0) as liability
      from (select distinct ticket_id, event_id from ticket_selections) s
      join tickets t on t.id = s.ticket_id and t.status = 'open'
      join events e on e.id = s.event_id
      join teams h on h.id = e.home_team_id
      join teams a on a.id = e.away_team_id
      group by e.id, h.name, a.name
      order by liability desc limit 5`);
    const [funds] = await db.execute<Record<string, string>>(sql`
      select
        coalesce((select sum(balance_cents) from wallet_accounts where kind = 'player' and balance_cents > 0), 0) as main,
        (select count(*) from wallet_accounts where kind = 'player' and balance_cents > 0) as funded,
        coalesce((select sum(balance_cents) from wallet_accounts where kind = 'player_bonus'), 0) as bonus,
        coalesce((select sum(balance_cents) from wallet_accounts where kind = 'withdrawals_pending'), 0) as pending_withdrawals,
        greatest(0, coalesce((select sum(amount_cents) from agent_commissions where status = 'earned'), 0) + coalesce((select sum(amount_cents) from agent_adjustments), 0) - coalesce((select sum(amount_cents) from agent_payouts), 0)) as agents_locked,
        coalesce((select sum(amount_cents) from free_bets where status = 'available' and expires_at > now()), 0) as free_bets`);
    const bigWins = await db.execute<Record<string, unknown>>(sql`
      select t.id, t.user_id, u.full_name, u.phone, t.stake_cents, t.total_odds_milli, t.payout_cents, t.settled_at, t.free_bet_id is not null as free_bet
      from tickets t join users u on u.id = t.user_id
      where t.status = 'won' and t.settled_at > now() - interval '24 hours'
      order by t.payout_cents desc limit 5`);
    // Last 7 days (report time zone): stakes and sportsbook profit per day.
    const days = await db.execute<{ day: string; stakes: string; profit: string }>(sql`
      with d as (select generate_series((now() at time zone ${tz})::date - 6, (now() at time zone ${tz})::date, interval '1 day')::date as day)
      select to_char(d.day, 'YYYY-MM-DD') as day,
        coalesce(-sum(e.amount_cents) filter (where t.kind = 'stake'), 0) as stakes,
        coalesce(-sum(e.amount_cents) filter (where t.kind in ('stake', 'payout', 'refund', 'cashout', 'commission') and not ${PROMO_TICKET}), 0) as profit
      from d
      left join ledger_transactions t on (t.created_at at time zone ${tz})::date = d.day and t.kind in ('stake', 'payout', 'refund', 'cashout', 'commission')
      left join ledger_entries e on e.transaction_id = t.id and e.account_id in (select id from wallet_accounts where kind = 'player')
      group by d.day order by d.day`);
    const player = (r: Record<string, unknown>) => ({ userId: n(r.user_id), name: (r.full_name as string | null) ?? null, phone: String(r.phone ?? '') });
    const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
    const zoomBets = n(open!.zoom_bets);
    return {
      openBets: {
        tickets: n(open!.tickets),
        stakesCents: n(open!.stakes),
        liabilityCents: n(open!.liability),
        biggestCents: n(open!.biggest),
        zoomBets,
        zoomStakesCents: n(open!.zoom_stakes),
        zoomLiabilityCents: n(open!.zoom_liability),
      },
      topTickets: topTickets.map((r) => ({ id: n(r.id), ...player(r), stakeCents: n(r.stake_cents), odds: n(r.total_odds_milli) / 1000, potentialCents: n(r.potential_payout_cents), legs: n(r.legs), freeBet: r.free_bet === true, bonus: r.bonus_stake === true, placedAt: iso(r.placed_at) })),
      topMatches: topMatches.map((r) => ({ eventId: n(r.id), name: `${String(r.home)} v ${String(r.away)}`, status: String(r.status), startsAt: iso(r.starts_at), tickets: n(r.tickets), stakesCents: n(r.stakes), liabilityCents: n(r.liability) })),
      funds: {
        mainCents: n(funds!.main),
        fundedWallets: n(funds!.funded),
        bonusCents: n(funds!.bonus),
        pendingWithdrawalsCents: n(funds!.pending_withdrawals),
        agentsLockedCents: n(funds!.agents_locked),
        freeBetsCents: n(funds!.free_bets),
      },
      bigWins: bigWins.map((r) => ({ id: n(r.id), ...player(r), stakeCents: n(r.stake_cents), odds: n(r.total_odds_milli) / 1000, payoutCents: n(r.payout_cents), freeBet: r.free_bet === true, settledAt: iso(r.settled_at) })),
      last7Days: days.map((d) => ({ day: d.day, stakesCents: n(d.stakes), profitCents: n(d.profit) })),
      timeZone: tz,
    };
  }
}

const query = z.object({ period: z.enum(PERIOD_PRESETS).default('today'), from: z.string().optional(), to: z.string().optional() });

@Controller('admin/analytics')
@UseGuards(AdminGuard)
export class AdminAnalyticsController {
  constructor(
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
    @Inject(DashboardService) private readonly dashboard: DashboardService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The admin home page: open bets and risk, money held for players, big wins, the last 7 days. */
  @Get('dashboard')
  overview() {
    return this.dashboard.overview();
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
    const r = await this.analytics.report(p.from, p.to);
    return { ...r, period: { preset: p.preset, fromDate: p.fromDate, toDate: p.toDate, timeZone: this.config.REPORTS_TIMEZONE } };
  }
}

/** Dashboard parts that staff can be given without the whole Analytics section. */
@Controller('admin')
@UseGuards(AdminGuard)
export class AdminDashboardPartsController {
  constructor(
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
    @Inject(DashboardService) private readonly dashboard: DashboardService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** "Today's money & profit": today and yesterday. */
  @Get('dash-today')
  async today() {
    const tz = this.config.REPORTS_TIMEZONE;
    const [t, y] = [resolvePeriod({ preset: 'today' }, tz), resolvePeriod({ preset: 'yesterday' }, tz)];
    const [today, yesterday] = await Promise.all([this.analytics.report(t.from, t.to), this.analytics.report(y.from, y.to)]);
    return { today, yesterday };
  }

  /** "Risk & money held": open bets, money held for players, the last 7 days, big tickets and wins. */
  @Get('dash-overview')
  overview() {
    return this.dashboard.overview();
  }
}

@Module({
  imports: [AdminModule, CasinoModule],
  controllers: [AdminAnalyticsController, AdminDashboardPartsController],
  providers: [AnalyticsService, DashboardService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}

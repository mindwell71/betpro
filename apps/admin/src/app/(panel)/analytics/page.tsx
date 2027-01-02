import { apiRequest } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, PageHeader } from '@/components/ui';
import { PeriodNav, readPeriod } from '@/components/period-nav';
import { ProfitChart } from './profit-chart';

export const metadata = { title: 'Analytics' };

interface Analytics {
  period: { preset: string; fromDate: string | null; toDate: string | null; timeZone: string };
  money: { depositsCents: number; depositsAfterFeesCents?: number; gatewayFeesCents?: number; gatewayFeeBp?: number; depositCount: number; depositors: number; withdrawalsCents: number; withdrawalCount: number; netDepositsCents: number; averageDepositCents: number };
  profit: { siteProfitCents: number; sportsbookProfitCents: number; casinoProfitCents: number; casinoAvailable: boolean; bonusesCents: number; promoWinningsCents?: number; agentCommissionCents: number; adjustmentsCents: number };
  sportsbook: { stakesCents: number; payoutsCents: number; refundsCents: number; paidToPlayersCents: number; marginBp: number; freeBetWinningsCents: number };
  casino?: { stakesCents: number; winsCents: number; refundsCents: number; players: number };
  totalStakesCents?: number;
  tickets: { placed: number; realMoney: number; freeBet: number; singles: number; multiples: number; open: number; won: number; lost: number; voided: number; winRateBp: number; averageStakeCents: number; biggestPayoutCents: number; bettors: number };
  promotions: { bonusTicketWinningsCents?: number; cashBonusesCents: number; bonusAccountGivenCents?: number; bonusAccountUnusedCents?: number; freeBetsGiven: number; freeBetsGivenCents: number; freeBetWinningsCents: number };
  agents: { totalCents: number; firstDepositCents: number; ticketsCents: number; competitionsCents: number };
  players: { newPlayers: number; viaAgents: number; totalPlayers: number; firstDepositors: number; activeBettors: number; balancesNowCents: number; fundedWallets: number };
  series: { unit: 'day' | 'month'; rows: { bucket: string; depositsCents: number; withdrawalsCents: number; sportsbookProfitCents: number }[] };
}

const pct = (bp: number) => `${(bp / 100).toFixed(1)}%`;
const signed = (c: number) => <span className={c < 0 ? 'text-red-600' : ''}>{formatUsd(c)}</span>;

function Tile({ label, value, note, strong }: { label: string; value: React.ReactNode; note?: string; strong?: boolean }) {
  return (
    <Card className={`p-4 ${strong ? 'border-brand-600 ring-1 ring-brand-600' : ''}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums sm:text-2xl" data-testid={`tile-${label}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </Card>
  );
}

function Rows({ title, rows }: { title: string; rows: [string, React.ReactNode, string?][] }) {
  return (
    <Card className="p-4">
      <h2 className="mb-2 font-bold">{title}</h2>
      <dl className="divide-y divide-line text-sm">
        {rows.map(([k, v, note]) => (
          <div key={k} className="flex items-baseline justify-between gap-3 py-1.5">
            <dt>{k}{note && <span className="block text-xs text-muted">{note}</span>}</dt>
            <dd className="font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = readPeriod(await searchParams);
  const qs = new URLSearchParams({ period: p.period, ...(p.from && { from: p.from }), ...(p.to && { to: p.to }) });
  const a = p.needsDates ? null : await apiRequest<Analytics>(`/analytics?${qs}`);
  const range = a?.period.fromDate ? (a.period.fromDate === a.period.toDate ? a.period.fromDate : `${a.period.fromDate} → ${a.period.toDate}`) : 'All time';

  return (
    <>
      <PageHeader title="Analytics" subtitle="Money in and out, profit and activity. Figures come from the wallet ledger, so they always match player balances." />
      <PeriodNav basePath="/analytics" period={p.period} from={p.from} to={p.to} />
      {!a ? (
        <Card className="p-4 text-sm text-muted">Choose a start and end date.</Card>
      ) : (
        <>
          <p className="mb-3 text-xs text-muted">{range} · days follow {a.period.timeZone.replace('_', ' ')} time</p>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile
              label="Total deposits"
              value={formatUsd(a.money.depositsAfterFeesCents ?? a.money.depositsCents)}
              note={`After the ${(a.money.gatewayFeeBp ?? 200) / 100}% gateway fee (${formatUsd(a.money.gatewayFeesCents ?? 0)}) · ${formatUsd(a.money.depositsCents)} paid in · ${a.money.depositCount} deposits · ${a.money.depositors} players`}
            />
            <Tile label="Total withdrawals" value={formatUsd(a.money.withdrawalsCents)} note={`${a.money.withdrawalCount} withdrawals`} />
            <Tile label="Net deposits" value={signed(a.money.netDepositsCents)} note="Deposits − withdrawals" />
            <Tile label="Site profit" value={signed(a.profit.siteProfitCents)} note="After bonuses, bonus-ticket winnings and agent commission" strong />
          </div>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Tile label="Total staked" value={formatUsd(a.totalStakesCents ?? a.sportsbook.stakesCents)} note="Sports tickets + casino bets, after refunds" />
            <Tile label="Sports stakes" value={formatUsd(a.sportsbook.stakesCents - a.sportsbook.refundsCents)} note="Real-money tickets, after void refunds" />
            <Tile label="Casino stakes" value={formatUsd((a.casino?.stakesCents ?? 0) - (a.casino?.refundsCents ?? 0))} note={`${a.casino?.players ?? 0} players`} />
          </div>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Tile label="Sportsbook profit" value={signed(a.profit.sportsbookProfitCents)} note={`Margin ${pct(a.sportsbook.marginBp)} of stakes`} />
            <Tile label="Casino profit" value={signed(a.profit.casinoProfitCents)} note={a.profit.casinoAvailable ? undefined : 'No casino games yet'} />
            <Tile label="Player balances now" value={formatUsd(a.players.balancesNowCents)} note={`Owed to players · ${a.players.fundedWallets} wallets with money`} />
          </div>

          <Card className="mb-4 p-4">
            <h2 className="font-bold">Sportsbook profit by {a.series.unit}</h2>
            <ProfitChart rows={a.series.rows} unit={a.series.unit} />
            {a.series.rows.length > 0 && (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer font-semibold text-brand-700">Show as table</summary>
                <table className="mt-2 w-full">
                  <thead className="text-left text-xs uppercase tracking-wide text-muted">
                    <tr><th className="py-1">{a.series.unit === 'day' ? 'Day' : 'Month'}</th><th className="py-1 text-right">Deposits</th><th className="py-1 text-right">Withdrawals</th><th className="py-1 text-right">Sportsbook profit</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {a.series.rows.map((r) => (
                      <tr key={r.bucket}><td className="py-1">{r.bucket}</td><td className="py-1 text-right">{formatUsd(r.depositsCents)}</td><td className="py-1 text-right">{formatUsd(r.withdrawalsCents)}</td><td className="py-1 text-right">{signed(r.sportsbookProfitCents)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </details>
            )}
          </Card>

          <div className="grid gap-3 lg:grid-cols-2">
            <Rows
              title="How site profit is made up"
              rows={[
                ['Sportsbook profit (real money only)', signed(a.profit.sportsbookProfitCents)],
                ['Casino profit', signed(a.profit.casinoProfitCents), a.profit.casinoAvailable ? undefined : 'No casino games yet'],
                ['Cash bonuses (promotions)', signed(-a.profit.bonusesCents)],
                ['Bonus & free-bet ticket winnings', signed(-(a.profit.promoWinningsCents ?? 0)), 'Kept apart from real-money betting'],
                ['Agent commission', signed(-a.profit.agentCommissionCents)],
                ['Manual credits − debits', signed(-a.profit.adjustmentsCents)],
                ['Site profit', signed(a.profit.siteProfitCents)],
              ]}
            />
            <Rows
              title="Sportsbook"
              rows={[
                ['Real-money stakes', formatUsd(a.sportsbook.stakesCents)],
                ['Refunded (void tickets)', formatUsd(a.sportsbook.refundsCents)],
                ['Paid to players', formatUsd(a.sportsbook.paidToPlayersCents), `Winnings ${formatUsd(a.sportsbook.payoutsCents)} + cash outs`],
                ['Profit margin', pct(a.sportsbook.marginBp)],
              ]}
            />
            {a.casino && (
              <Rows
                title="Casino"
                rows={[
                  ['Money staked', formatUsd(a.casino.stakesCents)],
                  ['Refunded', formatUsd(a.casino.refundsCents)],
                  ['Paid to players (wins)', formatUsd(a.casino.winsCents)],
                  ['Casino profit', signed(a.profit.casinoProfitCents)],
                  ['Players who played', String(a.casino.players)],
                ]}
              />
            )}
            <Rows
              title="Tickets (placed in this period)"
              rows={[
                ['Tickets placed', `${a.tickets.placed}`, `${a.tickets.realMoney} real money · ${a.tickets.freeBet} free bets`],
                ['Singles / multiples', `${a.tickets.singles} / ${a.tickets.multiples}`],
                ['Open · won · lost · void', `${a.tickets.open} · ${a.tickets.won} · ${a.tickets.lost} · ${a.tickets.voided}`],
                ['Player win rate', pct(a.tickets.winRateBp), 'Won ÷ settled'],
                ['Average stake', formatUsd(a.tickets.averageStakeCents)],
                ['Biggest payout', formatUsd(a.tickets.biggestPayoutCents)],
              ]}
            />
            <Rows
              title="Players"
              rows={[
                ['New players (verified)', `${a.players.newPlayers}`, `${a.players.viaAgents} through agents`],
                ['First-time depositors', `${a.players.firstDepositors}`],
                ['Players who bet', `${a.players.activeBettors}`],
                ['Players who deposited', `${a.money.depositors}`, `Average deposit ${formatUsd(a.money.averageDepositCents)}`],
                ['All players', `${a.players.totalPlayers}`],
              ]}
            />
            <Rows
              title="Promotions"
              rows={[
                ['Cash bonuses paid', formatUsd(a.promotions.cashBonusesCents)],
                ['Bonus account: given', formatUsd(a.promotions.bonusAccountGivenCents ?? 0)],
                ['Bonus account: unused now', formatUsd(a.promotions.bonusAccountUnusedCents ?? 0)],
                ['Free bets given', `${a.promotions.freeBetsGiven} · ${formatUsd(a.promotions.freeBetsGivenCents)}`],
                ['Bonus & free-bet ticket winnings paid', formatUsd(a.promotions.bonusTicketWinningsCents ?? 0), 'Not in sportsbook figures; taken off site profit'],
                ['Of which free-bet winnings', formatUsd(a.promotions.freeBetWinningsCents)],
              ]}
            />
            <Rows
              title="Agent commission"
              rows={[
                ['First deposits', formatUsd(a.agents.firstDepositCents)],
                ['Ticket stakes', formatUsd(a.agents.ticketsCents)],
                ['Competition bonuses', formatUsd(a.agents.competitionsCents)],
                ['Total', formatUsd(a.agents.totalCents)],
              ]}
            />
          </div>
        </>
      )}
    </>
  );
}

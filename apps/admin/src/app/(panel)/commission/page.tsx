import Link from 'next/link';
import { apiRequest } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export const metadata = { title: 'Company commission' };

interface Report {
  totals: { winningTickets: number; stakeCents: number; grossCents: number; netWinningsCents: number; commissionCents: number; paidCents: number };
  ratePercent: number;
  period: { preset: string; fromDate: string | null; toDate: string | null };
  data: { id: number; userId: number; stakeCents: number; grossPayoutCents: number | null; netWinningsCents: number; commissionCents: number | null; payoutCents: number | null; settledAt: string | null }[];
  total: number;
  page: number;
  pageSize: number;
}

const PERIODS = [
  ['yesterday', 'Yesterday'],
  ['today', 'Today'],
  ['this_month', 'This month'],
  ['this_year', 'This year'],
  ['all_time', 'All time'],
  ['custom', 'Custom'],
] as const;

export default async function CommissionPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const period = PERIODS.some(([p]) => p === sp.period) ? sp.period! : 'today';
  const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const from = date(sp.from);
  const to = date(sp.to);
  const page = Math.max(1, Number(sp.page) || 1);
  const needsDates = period === 'custom' && (!from || !to);
  const qs = new URLSearchParams({ period, page: String(page), ...(from && { from }), ...(to && { to }) });
  const r = needsDates ? null : await apiRequest<Report>(`/house-commission?${qs}`);
  const href = (p: number) => `/commission?${new URLSearchParams({ period, page: String(p), ...(from && { from }), ...(to && { to }) })}`;

  return (
    <>
      <PageHeader title="Company commission" subtitle={`BetProStar keeps ${r?.ratePercent ?? 40}% of net winnings on winning tickets. Never on losing bets or stakes. Calculated automatically at settlement.`} />
      <nav className="mb-3 flex flex-wrap gap-1.5" aria-label="Period">
        {PERIODS.map(([p, label]) => (
          <Link key={p} href={`/commission?period=${p}`} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${p === period ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}>
            {label}
          </Link>
        ))}
      </nav>
      {period === 'custom' && (
        <form className="mb-4 flex flex-wrap items-end gap-2">
          <input type="hidden" name="period" value="custom" />
          <label className="text-xs font-semibold text-muted">From<input type="date" name="from" defaultValue={from} required className="mt-1 block rounded-lg border border-line px-2 py-1.5 text-sm" /></label>
          <label className="text-xs font-semibold text-muted">To<input type="date" name="to" defaultValue={to} required className="mt-1 block rounded-lg border border-line px-2 py-1.5 text-sm" /></label>
          <button className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Show</button>
        </form>
      )}
      {!r ? (
        <Card className="p-4 text-sm text-muted">Choose a start and end date.</Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ['Company commission', formatUsd(r.totals.commissionCents), 'text-green-700'],
              ['Winning tickets', r.totals.winningTickets.toLocaleString(), ''],
              ['Net winnings', formatUsd(r.totals.netWinningsCents), ''],
              ['Paid to customers', formatUsd(r.totals.paidCents), ''],
            ].map(([label, value, cls]) => (
              <Card key={label} className="p-4">
                <p className="text-xs text-muted">{label}</p>
                <p className={`text-2xl font-bold tabular-nums ${cls}`} data-testid={`total-${label}`}>{value}</p>
              </Card>
            ))}
          </div>
          <Card className="overflow-x-auto">
            {r.data.length === 0 ? (
              <Empty>No winning tickets settled in this period.</Empty>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
                  <tr><th className="px-4 py-2.5">Ticket</th><th className="px-4 py-2.5">Settled</th><th className="px-4 py-2.5">Stake</th><th className="px-4 py-2.5">Gross win</th><th className="px-4 py-2.5">Net winnings</th><th className="px-4 py-2.5">Commission ({r.ratePercent}%)</th><th className="px-4 py-2.5">Paid to customer</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {r.data.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-2"><span className="font-semibold">#{t.id}</span> <Link href={`/users/${t.userId}`} className="text-xs text-brand-600">Player #{t.userId}</Link></td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs text-muted">{t.settledAt ? <LocalTime iso={t.settledAt} /> : ''}</td>
                      <td className="px-4 py-2 tabular-nums">{formatUsd(t.stakeCents)}</td>
                      <td className="px-4 py-2 tabular-nums">{formatUsd(t.grossPayoutCents ?? 0)}</td>
                      <td className="px-4 py-2 tabular-nums">{formatUsd(t.netWinningsCents)}</td>
                      <td className="px-4 py-2 font-semibold tabular-nums text-green-700">{formatUsd(t.commissionCents ?? 0)}</td>
                      <td className="px-4 py-2 tabular-nums">{formatUsd(t.payoutCents ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Pagination page={r.page} pageSize={r.pageSize} total={r.total} href={href} />
        </>
      )}
    </>
  );
}

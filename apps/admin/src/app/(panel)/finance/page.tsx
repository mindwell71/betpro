import { apiRequest, type Me } from '@/lib/api';
import { BankCard, type Bank } from '@/components/bank-card';
import { GatewayFeeForm } from '@/components/gateway-fee-form';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader } from '@/components/ui';
import { PeriodNav, readPeriod } from '@/components/period-nav';
import { deleteBusinessEntryAction } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { EntryForm } from './entry-form';
import { Partners, type Partner } from './partners';

export const metadata = { title: 'Business finance' };

interface Finance {
  range: { preset: string; fromDate: string | null; toDate: string | null; timeZone: string };
  period: { bettingProfitCents: number; expensesCents: number; netProfitCents: number; investedCents: number; distributedCents: number; expensesByCategory: Cat[]; investmentByCategory: Cat[] };
  allTime: { bettingProfitCents: number; expensesCents: number; netProfitCents: number; investedCents: number; paidBackBp: number | null; positionCents: number; distributedCents: number; retainedCents: number };
  partners: Partner[];
  entries: { id: number; kind: 'investment' | 'expense' | 'distribution'; category: string; amountCents: number; note: string | null; occurredOn: string; partnerId: number | null }[];
}
type Cat = { category: string; totalCents: number; entries: number };

const money = (c: number) => <span className={c < 0 ? 'text-red-600' : ''}>{formatUsd(c)}</span>;

function Tile({ label, value, note, strong }: { label: string; value: React.ReactNode; note?: string; strong?: boolean }) {
  return (
    <Card className={`p-4 ${strong ? 'border-brand-600 ring-1 ring-brand-600' : ''}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums sm:text-2xl" data-testid={`tile-${label}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </Card>
  );
}

function Breakdown({ title, rows, total }: { title: string; rows: Cat[]; total: number }) {
  return (
    <Card className="p-4">
      <h2 className="mb-2 font-bold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Nothing in this period.</p>
      ) : (
        <dl className="divide-y divide-line text-sm">
          {rows.map((r) => (
            <div key={r.category} className="flex items-baseline justify-between gap-3 py-1.5">
              <dt>{r.category} <span className="text-xs text-muted">({r.entries})</span></dt>
              <dd className="font-semibold tabular-nums">{formatUsd(r.totalCents)} <span className="text-xs font-normal text-muted">{total ? `${Math.round((r.totalCents / total) * 100)}%` : ''}</span></dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await apiRequest<Me>('/me');
  if (me.role !== 'owner') {
    return (
      <>
        <PageHeader title="Business finance" />
        <Card className="p-6 text-sm">Only the owner can see the business books.</Card>
      </>
    );
  }
  const sp = await searchParams;
  const p = readPeriod({ ...sp, period: sp.period ?? 'this_month' });
  const qs = new URLSearchParams({ period: p.period, ...(p.from && { from: p.from }), ...(p.to && { to: p.to }) });
  const [bank, fee] = await Promise.all([apiRequest<Bank>('/finance/bank'), apiRequest<{ percent: number; since: string }>('/finance/gateway-fee')]);
  const f = p.needsDates ? null : await apiRequest<Finance>(`/finance?${qs}`);
  const partnerList = f?.partners ?? (await apiRequest<Finance>('/finance?period=today')).partners;
  const partnerName = (pid: number | null) => partnerList.find((x) => x.id === pid)?.name;
  const range = f?.range.fromDate ? (f.range.fromDate === f.range.toDate ? f.range.fromDate : `${f.range.fromDate} → ${f.range.toDate}`) : 'All time';
  return (
    <>
      <PageHeader
        title="Business finance"
        subtitle="Your own books: money you invest into the business, and business expenses. Expenses are taken off the betting profit to give your real (net) profit. Player wallets are never touched. Only you (the owner) can see this page."
      />
      <div id="bank">
        <BankCard bank={bank} />
      </div>
      <Card className="mb-4 p-4">
        <h2 className="mb-1 font-bold">Payment gateway fee</h2>
        <p className="mb-3 text-sm text-muted">
          The payment gateway keeps this share of every deposit made through it. Players still get the full amount on their balance; the fee is counted automatically as a business
          cost: it comes off the money in the business, the profit after expenses and partners&apos; profit. Deposits staff add by hand are not charged. Only deposits paid from the &ldquo;Counting from&rdquo; day are counted, so your totals match the gateway from that day on.
        </p>
        <GatewayFeeForm percent={fee.percent} since={fee.since} />
      </Card>
      {bank.days.length > 0 && (
        <Card className="mb-4 overflow-x-auto">
          <h2 className="border-b border-line px-4 py-3 font-bold">Bank, day by day</h2>
          <table className="w-full text-sm" aria-label="Bank day by day">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Day</th>
                <th className="px-2 py-2 font-medium">+ Deposits</th>
                <th className="px-2 py-2 font-medium">+ Invested</th>
                <th className="px-2 py-2 font-medium">− Withdrawals</th>
                <th className="px-2 py-2 font-medium">− Expenses</th>
                <th className="px-2 py-2 font-medium">− Gateway fees</th>
                <th className="px-2 py-2 font-medium">− Partners</th>
                <th className="px-4 py-2 font-medium">Bank at end of day</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {bank.days.map((d) => (
                <tr key={d.day}>
                  <td className="px-4 py-2 font-semibold">{d.day}</td>
                  <td className="px-2 py-2 text-green-700">{formatUsd(d.depositsCents)}</td>
                  <td className="px-2 py-2 text-green-700">{formatUsd(d.investedCents)}</td>
                  <td className="px-2 py-2 text-red-600">{formatUsd(d.withdrawalsCents)}</td>
                  <td className="px-2 py-2 text-red-600">{formatUsd(d.expensesCents)}</td>
                  <td className="px-2 py-2 text-red-600">{formatUsd(d.gatewayFeesCents)}</td>
                  <td className="px-2 py-2 text-red-600">{formatUsd(d.partnersCents)}</td>
                  <td className={`px-4 py-2 font-bold ${d.balanceCents < 0 ? 'text-red-600' : ''}`}>{formatUsd(d.balanceCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {bank.history.length > 1 && (
        <p className="mb-4 text-xs text-muted">
          Earlier bank amounts you typed: {bank.history.slice(1).map((h) => `${formatUsd(h.amountCents)} (${new Date(h.at).toLocaleDateString('en-GB')})`).join(' · ')}
        </p>
      )}

      <Card className="mb-4 p-4">
        <h2 className="mb-3 font-bold">Add money in or an expense</h2>
        <EntryForm partners={partnerList.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name }))} />
      </Card>
      <PeriodNav basePath="/finance" period={p.period} from={p.from} to={p.to} />
      {!f ? (
        <Card className="p-6 text-sm text-muted">Pick the dates.</Card>
      ) : (
        <>
          <p className="mb-2 text-sm text-muted">{range} · {f.range.timeZone}</p>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Betting profit" value={money(f.period.bettingProfitCents)} note="Site profit (see Analytics)" />
            <Tile label="Expenses" value={money(-f.period.expensesCents)} />
            <Tile label="Net profit" value={money(f.period.netProfitCents)} note="Betting profit − expenses" strong />
            <Tile label="Money invested" value={formatUsd(f.period.investedCents)} note="In this period (not counted as profit)" />
          </div>
          <div className="mb-4 grid gap-3 lg:grid-cols-2">
            <Breakdown title="Expenses by category" rows={f.period.expensesByCategory} total={f.period.expensesCents} />
            <Breakdown title="Money invested by source" rows={f.period.investmentByCategory} total={f.period.investedCents} />
          </div>
          <Card className="mb-4 p-4">
            <h2 className="mb-2 font-bold">Since the start</h2>
            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-3"><dt>Total invested</dt><dd className="font-semibold tabular-nums">{formatUsd(f.allTime.investedCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Betting profit</dt><dd className="font-semibold tabular-nums">{money(f.allTime.bettingProfitCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Total expenses</dt><dd className="font-semibold tabular-nums">{money(-f.allTime.expensesCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Net profit</dt><dd className="font-semibold tabular-nums">{money(f.allTime.netProfitCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Investment earned back</dt><dd className="font-semibold tabular-nums" data-testid="paid-back">{f.allTime.paidBackBp === null ? '—' : `${(f.allTime.paidBackBp / 100).toFixed(1)}%`}</dd></div>
              <div className="flex justify-between gap-3"><dt>Invested + net profit</dt><dd className="font-semibold tabular-nums">{money(f.allTime.positionCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Profit paid out to partners</dt><dd className="font-semibold tabular-nums">{money(-f.allTime.distributedCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Kept in the business</dt><dd className="font-semibold tabular-nums">{money(f.allTime.retainedCents)}</dd></div>
            </dl>
          </Card>
          <Card className="mb-4 p-4">
            <h2 className="mb-1 font-bold">Partners</h2>
            <p className="mb-3 text-sm text-muted">Record who owns the business and how much. Each partner’s share of the profit is worked out from the net profit; record money you pay them as “Profit paid to a partner”. Real investors should still have a signed agreement made with a lawyer.</p>
            <Partners partners={f.partners} />
          </Card>
          <h2 className="mb-2 font-bold">Entries</h2>
          <Card className="overflow-x-auto">
            {f.entries.length === 0 ? (
              <Empty>No entries in this period.</Empty>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
                  <tr><th className="px-4 py-2.5">Date</th><th className="px-4 py-2.5">Type</th><th className="px-4 py-2.5">Category</th><th className="px-4 py-2.5">Note</th><th className="px-4 py-2.5 text-right">Amount</th><th className="px-4 py-2.5" /></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {f.entries.map((e) => (
                    <tr key={e.id}>
                      <td className="px-4 py-2.5 tabular-nums">{e.occurredOn}</td>
                      <td className="px-4 py-2.5"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${e.kind === 'investment' ? 'bg-green-100 text-green-800' : e.kind === 'distribution' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700'}`}>{e.kind === 'investment' ? 'Money in' : e.kind === 'distribution' ? 'Profit paid out' : 'Expense'}</span></td>
                      <td className="px-4 py-2.5">{e.category}{partnerName(e.partnerId) ? <span className="block text-xs text-muted">{partnerName(e.partnerId)}</span> : null}</td>
                      <td className="max-w-xs px-4 py-2.5 text-xs text-muted">{e.note}</td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{e.kind === 'investment' ? '+' : '−'}{formatUsd(e.amountCents)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <form action={deleteBusinessEntryAction.bind(null, e.id)}>
                          <ActionButton variant="danger" title="Remove this entry (kept in the Audit log)">Delete</ActionButton>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}
    </>
  );
}

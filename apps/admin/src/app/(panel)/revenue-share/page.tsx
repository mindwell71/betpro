import Link from 'next/link';
import { apiRequest, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader } from '@/components/ui';
import { AutoRefresh } from '@/components/auto-refresh';
import { PayForm, RejectForm, RunEarnings } from '../partner-investments/forms';

export const metadata = { title: 'Revenue share' };

interface Overview {
  rules: { earningsWithdrawalDay?: number; approverEmail?: string };
  withdrawals: { id: number; partnerName: string; accountPhone: string | null; kind: 'earnings' | 'capital'; amountCents: number; status: 'pending' | 'paid' | 'rejected'; payableOn: string; rejectReason: string | null; createdAt: string; decidedBy?: string | null }[];
  today: { day: string; profitCents: number; partnersCents: number };
  partners: {
    id: number;
    name: string;
    accountPhone: string | null;
    ownershipBp: number;
    active: boolean;
    expired: boolean;
    earningsStart: string | null;
    earningsUntil: string | null;
    maxDailyEarningsCents: number | null;
    todayEstimateCents: number;
    thisMonthCents: number;
    earnedCents: number;
    paidOutCents: number;
    earningsAvailableCents: number;
  }[];
  totals: { earnedCents: number; owedCents: number; pendingRequests: number };
  daily?: { partnerId: number; partnerName: string; day: string; profitCents: number; shareBp: number; shareCents: number; earnedCents: number }[];
}

const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
const th = 'px-3 py-2';
const thR = 'px-3 py-2 text-right';

/** Partners' revenue share in one place: live today, each partner's terms and totals, and every day worked out. */
export default async function RevenueSharePage() {
  const me = await apiRequest<Me>('/me');
  if (me.role !== 'owner') return <Card className="p-6 text-sm">Only the owner can see revenue share.</Card>;
  const o = await apiRequest<Overview>('/partner-investments');
  const live = o.partners.filter((p) => p.active && !p.expired);
  const totalShareBp = live.reduce((a, p) => a + p.ownershipBp, 0);
  const wd = o.rules.earningsWithdrawalDay ?? 24;
  return (
    <>
      <AutoRefresh seconds={60} />
      <PageHeader title="Revenue share" subtitle="Partners earn their % of each day's site profit, up to their daily maximum, worked out automatically when the day ends. A day with a loss earns nothing." />

      <section aria-label="Today live" className="mb-5 grid grid-cols-2 gap-2.5 md:grid-cols-4">
        <Box label="Site profit today (live)" value={formatUsd(o.today.profitCents)} tone={o.today.profitCents < 0 ? 'bad' : 'good'} testid="rs-profit" />
        <Box label="Partners' share today (live)" value={formatUsd(o.today.partnersCents)} testid="rs-today" />
        <Box label="Shared out of profit" value={pct(totalShareBp)} note={`${live.length} active partner${live.length === 1 ? '' : 's'}`} />
        <Box label="Owed to partners" value={formatUsd(o.totals.owedCents)} note={`Withdrawals on the ${wd ? `${wd}th` : 'any day'}${o.totals.pendingRequests ? ` · ${o.totals.pendingRequests} waiting` : ''}`} />
      </section>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Partners</h2>
        <span className="flex flex-wrap gap-2 text-sm">
          <Link href="/finance" className="font-semibold text-brand-600">Set % and daily maximum →</Link>
          <Link href="/partner-investments" className="font-semibold text-brand-600">Withdrawals & rules →</Link>
        </span>
      </div>
      <Card className="mb-6 overflow-x-auto p-3">
        {o.partners.length === 0 ? (
          <Empty>No partners yet. Add them in Business finance.</Empty>
        ) : (
          <table className="w-full min-w-[820px] text-sm" aria-label="Partners revenue share">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className={th}>Partner</th>
                <th className={thR}>Share %</th>
                <th className={thR}>Max per day</th>
                <th className={thR}>Today (live)</th>
                <th className={thR}>This month</th>
                <th className={thR}>Total earned</th>
                <th className={thR}>Paid</th>
                <th className={thR}>Owed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {o.partners.map((p) => (
                <tr key={p.id} className={p.active && !p.expired ? '' : 'opacity-60'} data-testid="rs-partner">
                  <td className={th}>
                    <span className="block font-semibold">{p.name}</span>
                    <span className="block text-xs text-muted">{!p.active ? 'Stopped' : p.expired ? 'Period ended' : p.earningsUntil ? `Until ${p.earningsUntil}` : 'No end date'}</span>
                  </td>
                  <td className={`${thR} font-bold tabular-nums`}>{pct(p.ownershipBp)}</td>
                  <td className={`${thR} tabular-nums`}>{p.maxDailyEarningsCents != null ? formatUsd(p.maxDailyEarningsCents) : 'No limit'}</td>
                  <td className={`${thR} font-bold tabular-nums text-green-700`}>{formatUsd(p.todayEstimateCents)}</td>
                  <td className={`${thR} tabular-nums`}>{formatUsd(p.thisMonthCents)}</td>
                  <td className={`${thR} tabular-nums`}>{formatUsd(p.earnedCents)}</td>
                  <td className={`${thR} tabular-nums`}>{formatUsd(p.paidOutCents)}</td>
                  <td className={`${thR} font-bold tabular-nums`}>{formatUsd(Math.max(0, p.earnedCents - p.paidOutCents))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">Withdrawal requests</h2>
        <span className="text-xs text-muted">Partners ask on the {wd ? `${wd}th` : 'any day'} of the month · approved by {o.rules.approverEmail ?? 'betprostar@gmail.com'}</span>
      </div>
      <Card className="mb-6 overflow-x-auto p-3">
        {o.withdrawals.filter((w) => w.kind === 'earnings').length === 0 ? (
          <Empty>No withdrawal requests yet.</Empty>
        ) : (
          <table className="w-full min-w-[720px] text-sm" aria-label="Revenue share withdrawals">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className={th}>Asked on</th><th className={th}>Partner</th><th className={thR}>Amount</th><th className={th}>Status</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {o.withdrawals
                .filter((w) => w.kind === 'earnings')
                .map((w) => (
                  <tr key={w.id} data-testid="rs-withdrawal">
                    <td className={th}>{w.createdAt.slice(0, 10)}</td>
                    <td className={th}><span className="font-semibold">{w.partnerName}</span>{w.accountPhone && <span className="block text-xs text-muted">{w.accountPhone}</span>}</td>
                    <td className={`${thR} font-bold tabular-nums`}>{formatUsd(w.amountCents)}</td>
                    <td className={th}>
                      {w.status === 'pending' ? 'Waiting' : w.status === 'paid' ? 'Paid' : `Rejected: ${w.rejectReason}`}
                      {w.status !== 'pending' && w.decidedBy && <span className="block text-xs text-muted">by {w.decidedBy}</span>}
                    </td>
                    <td className="py-2 text-right">
                      {w.status === 'pending' && (
                        <div className="flex flex-wrap items-start justify-end gap-2">
                          <PayForm withdrawalId={w.id} />
                          <RejectForm withdrawalId={w.id} />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </Card>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Day by day</h2>
        <RunEarnings />
      </div>
      <Card className="overflow-x-auto p-3">
        {!o.daily || o.daily.length === 0 ? (
          <Empty>No days worked out yet. Each day is worked out automatically once it is over.</Empty>
        ) : (
          <table className="w-full min-w-[640px] text-sm" aria-label="Revenue share by day">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className={th}>Day</th><th className={th}>Partner</th><th className={thR}>Site profit</th><th className={thR}>Share %</th><th className={thR}>Share</th><th className={thR}>Earned (after max)</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {o.daily.map((e) => (
                <tr key={`${e.partnerId}-${e.day}`}>
                  <td className={th}>{e.day}</td>
                  <td className={th}>{e.partnerName}</td>
                  <td className={`${thR} tabular-nums ${e.profitCents < 0 ? 'text-red-700' : ''}`}>{formatUsd(e.profitCents)}</td>
                  <td className={`${thR} tabular-nums`}>{pct(e.shareBp)}</td>
                  <td className={`${thR} tabular-nums`}>{formatUsd(e.shareCents)}</td>
                  <td className={`${thR} font-bold tabular-nums`}>{formatUsd(e.earnedCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function Box({ label, value, note, tone, testid }: { label: string; value: string; note?: string; tone?: 'good' | 'bad'; testid?: string }) {
  return (
    <div className="rounded-xl bg-white p-3 ring-1 ring-line">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-1 text-2xl font-black tabular-nums ${tone === 'good' ? 'text-green-700' : tone === 'bad' ? 'text-red-600' : ''}`} data-testid={testid}>{value}</p>
      {note && <p className="text-xs text-muted">{note}</p>}
    </div>
  );
}

import { apiRequest, type Me } from '@/lib/api';
import { Card, Empty, PageHeader } from '@/components/ui';
import { ActionButton } from '@/components/action-button';
import { DeleteButton } from '@/components/delete-button';
import { formatUsd } from '@/lib/money';
import { deletePartnerPackageAction, payPartnerWithdrawalAction } from '../../actions';
import { ApproveForm, PackageForm, RejectForm, RulesForm, RunEarnings, type PartnerPackage, type PartnerRules } from './forms';

export const metadata = { title: 'Partner investments' };

interface Overview {
  rules: PartnerRules;
  packages: PartnerPackage[];
  totals: { capitalInBusinessCents: number; earnedCents: number; owedCents: number; pendingRequests: number };
  partners: {
    id: number;
    name: string;
    accountPhone: string | null;
    packageName: string | null;
    ownershipBp: number;
    active: boolean;
    earningsStart: string | null;
    earningsUntil: string | null;
    expired: boolean;
    capitalReturnable: boolean;
    capitalInBusinessCents: number;
    capitalAvailableCents: number;
    earnedCents: number;
    paidOutCents: number;
    earningsAvailableCents: number;
  }[];
  withdrawals: { id: number; partnerName: string; accountPhone: string | null; kind: 'earnings' | 'capital'; amountCents: number; status: 'pending' | 'paid' | 'rejected'; payableOn: string; note: string | null; rejectReason: string | null; createdAt: string }[];
  daily?: { partnerId: number; partnerName: string; day: string; profitCents: number; shareBp: number; shareCents: number; earnedCents: number }[];
  earnings: { partnerId: number; partnerName: string; month: string; netProfitCents: number; lossBroughtCents: number; activeDays: number; shareCents: number; earnedCents: number }[];
  packageRequests: { id: number; fullName: string; phone: string; packageId: number; packageName: string; message: string; createdAt: string }[];
}

const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
const th = 'py-2 pr-3';
const thR = 'py-2 pr-3 text-right';

export default async function PartnerInvestmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await apiRequest<Me>('/me');
  if (me.role !== 'owner') {
    return (
      <>
        <PageHeader title="Partner investments" />
        <Card className="p-6 text-sm">Only the owner can see partner investments.</Card>
      </>
    );
  }
  const [o, sp] = await Promise.all([apiRequest<Overview>('/partner-investments'), searchParams]);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Harare' });
  const pkgPrice = new Map(o.packages.map((p) => [p.id, p.investmentCents]));
  return (
    <>
      <PageHeader
        title="Partner investments"
        subtitle="Packages, partners' earnings from the real net profit, and their withdrawal requests. The site never takes or sends the money: you receive and pay it yourself, and record it here."
      />
      {sp.approved && (
        <p role="status" className="mb-4 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
          {sp.approved === 'renewed' ? 'Partnership renewed' : 'Partner added'} and the investment recorded.
          {sp.unlinked && ' No BetProStar account uses their phone number, so they have no partner dashboard yet: link their account in Business finance → Partners.'}
        </p>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Partners’ capital in the business', o.totals.capitalInBusinessCents],
          ['Earned by partners (all time)', o.totals.earnedCents],
          ['Earnings not paid yet', o.totals.owedCents],
        ].map(([label, v]) => (
          <Card key={label as string} className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
            <p className="mt-1 text-xl font-extrabold tabular-nums">{formatUsd(v as number)}</p>
          </Card>
        ))}
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Withdrawal requests waiting</p>
          <p className="mt-1 text-xl font-extrabold tabular-nums" data-testid="pi-pending">{o.totals.pendingRequests}</p>
        </Card>
      </div>

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-bold">Package requests</h2>
        {o.packageRequests.length === 0 ? (
          <Empty>No package requests waiting.</Empty>
        ) : (
          <div className="space-y-3">
            {o.packageRequests.map((q) => (
              <Card key={q.id} className="p-4">
                <div className="space-y-2" data-testid="package-request">
                <p className="font-bold">
                  {q.fullName} <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">{q.packageName}</span>
                </p>
                <p className="text-sm"><a href={`tel:${q.phone}`} className="font-semibold text-brand-700 underline">{q.phone}</a> · {new Date(q.createdAt).toLocaleString('en-GB', { timeZone: 'Africa/Harare' })}</p>
                <p className="whitespace-pre-wrap text-sm">{q.message}</p>
                <ApproveForm enquiryId={q.id} investmentCents={pkgPrice.get(q.packageId) ?? 0} />
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-bold">Withdrawal requests</h2>
        {o.withdrawals.length === 0 ? (
          <Empty>No withdrawal requests yet.</Empty>
        ) : (
          <Card className="overflow-x-auto p-3">
            <table className="w-full min-w-[760px] text-sm" aria-label="Partner withdrawal requests">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr><th className={th}>Partner</th><th className={th}>What</th><th className={thR}>Amount</th><th className={th}>Pay from</th><th className={th}>Status</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {o.withdrawals.map((w) => (
                  <tr key={w.id} data-testid="partner-withdrawal">
                    <td className={th}><span className="font-semibold">{w.partnerName}</span>{w.accountPhone && <span className="block text-xs text-muted">{w.accountPhone}</span>}</td>
                    <td className={th}>{w.kind === 'earnings' ? 'Earnings' : 'Invested money back'}{w.note && <span className="block text-xs text-muted">{w.note}</span>}</td>
                    <td className={`${thR} font-bold tabular-nums`}>{formatUsd(w.amountCents)}</td>
                    <td className={th}>{w.payableOn}{w.status === 'pending' && w.payableOn > today && <span className="block text-xs text-amber-700">notice period</span>}</td>
                    <td className={th}>{w.status === 'rejected' ? `Rejected: ${w.rejectReason}` : w.status === 'paid' ? 'Paid' : 'Waiting'}</td>
                    <td className="py-2">
                      {w.status === 'pending' && (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <form action={payPartnerWithdrawalAction.bind(null, w.id)}><ActionButton variant="primary">Mark paid</ActionButton></form>
                          <RejectForm withdrawalId={w.id} />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">Pay the partner yourself, then press Mark paid: it is recorded in Business finance (earnings as profit paid out, capital as capital returned).</p>
          </Card>
        )}
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-bold">Partners</h2>
        {o.partners.length === 0 ? (
          <Empty>No partners yet. Approve a package request, or add a partner in Business finance.</Empty>
        ) : (
          <Card className="overflow-x-auto p-3">
            <table className="w-full min-w-[900px] text-sm" aria-label="Partner balances">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr><th className={th}>Partner</th><th className={thR}>Share</th><th className={th}>Earning period</th><th className={thR}>Capital in</th><th className={thR}>Capital can ask back</th><th className={thR}>Earned</th><th className={thR}>Paid out</th><th className={thR}>Earnings available</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {o.partners.map((p) => (
                  <tr key={p.id} className={p.active ? '' : 'opacity-50'}>
                    <td className={th}><span className="font-semibold">{p.name}</span><span className="block text-xs text-muted">{[p.packageName, p.accountPhone ?? 'no account linked'].filter(Boolean).join(' · ')}</span></td>
                    <td className={`${thR} tabular-nums`}>{pct(p.ownershipBp)}</td>
                    <td className={`${th} text-xs`}>{p.earningsStart ?? '–'} → {p.earningsUntil ?? 'no end'}{p.expired && <span className="ml-1 rounded bg-red-50 px-1.5 font-semibold text-red-700">ended</span>}</td>
                    <td className={`${thR} tabular-nums`}>{formatUsd(p.capitalInBusinessCents)}</td>
                    <td className={`${thR} tabular-nums`}>{p.capitalReturnable ? formatUsd(p.capitalAvailableCents) : 'Not returnable'}</td>
                    <td className={`${thR} tabular-nums`}>{formatUsd(p.earnedCents)}</td>
                    <td className={`${thR} tabular-nums`}>{formatUsd(p.paidOutCents)}</td>
                    <td className={`${thR} font-bold tabular-nums`}>{formatUsd(p.earningsAvailableCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">Edit a partner’s share, account, capital-back choice, daily maximum or earning period in Business finance → Partners.</p>
          </Card>
        )}
      </section>

      <section className="mb-6">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">Daily earnings (revenue share)</h2>
          <RunEarnings />
        </div>
        <p className="mb-2 text-xs text-muted">Worked out automatically each day once it is over: each partner&apos;s % of that day&apos;s site profit, up to their daily maximum. A day with a loss earns nothing.</p>
        {!o.daily || o.daily.length === 0 ? (
          <Empty>No days worked out yet.</Empty>
        ) : (
          <Card className="overflow-x-auto p-3">
            <table className="w-full min-w-[640px] text-sm" aria-label="Daily partner earnings">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr><th className={th}>Day</th><th className={th}>Partner</th><th className={thR}>Site profit</th><th className={thR}>Share %</th><th className={thR}>Share</th><th className={thR}>Earned (after daily max)</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {o.daily.map((e) => (
                  <tr key={`${e.partnerId}-${e.day}`}>
                    <td className={th}>{e.day}</td>
                    <td className={th}>{e.partnerName}</td>
                    <td className={`${thR} tabular-nums ${e.profitCents < 0 ? 'text-red-700' : ''}`}>{formatUsd(e.profitCents)}</td>
                    <td className={`${thR} tabular-nums`}>{(e.shareBp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%</td>
                    <td className={`${thR} tabular-nums`}>{formatUsd(e.shareCents)}</td>
                    <td className={`${thR} font-bold tabular-nums`}>{formatUsd(e.earnedCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      {o.earnings.length > 0 && (
      <section className="mb-6">
        <h2 className="mb-2 text-lg font-bold">Earlier monthly earnings</h2>
        {(
          <Card className="overflow-x-auto p-3">
            <table className="w-full min-w-[720px] text-sm" aria-label="Monthly partner earnings">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr><th className={th}>Month</th><th className={th}>Partner</th><th className={thR}>Net profit</th><th className={thR}>Loss made up</th><th className={thR}>Days</th><th className={thR}>Share</th><th className={thR}>Earned</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {o.earnings.map((e) => (
                  <tr key={`${e.partnerId}-${e.month}`}>
                    <td className={th}>{e.month}</td>
                    <td className={th}>{e.partnerName}</td>
                    <td className={`${thR} tabular-nums ${e.netProfitCents < 0 ? 'text-red-700' : ''}`}>{formatUsd(e.netProfitCents)}</td>
                    <td className={`${thR} tabular-nums`}>{formatUsd(e.lossBroughtCents)}</td>
                    <td className={`${thR} tabular-nums`}>{e.activeDays}</td>
                    <td className={`${thR} tabular-nums`}>{formatUsd(e.shareCents)}</td>
                    <td className={`${thR} font-bold tabular-nums`}>{formatUsd(e.earnedCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>
      )}

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-bold">Packages</h2>
        <Card className="space-y-3 p-4">
          {o.packages.length > 0 && (
            <ul className="divide-y divide-line">
              {o.packages.map((p) => (
                <li key={p.id} className={`flex flex-wrap items-center justify-between gap-2 py-2 ${p.active ? '' : 'opacity-60'}`} data-testid={`package-${p.name}`}>
                  <span>
                    <span className="font-semibold">{p.name}</span>{!p.active && ' (hidden)'}
                    <span className="block text-xs text-muted">
                      {formatUsd(p.investmentCents)} for {pct(p.ownershipBp)} of the net profit · {p.durationDays ? `${p.durationDays} days` : 'no end'} · capital back: {p.capitalReturnable ? 'yes' : 'no'}
                      {p.maxDailyEarningsCents != null ? ` · max ${formatUsd(p.maxDailyEarningsCents)}/day` : ''}
                    </span>
                  </span>
                  <DeleteButton action={deletePartnerPackageAction.bind(null, p.id)} confirm={`Delete the ${p.name} package? Partners already on it keep their terms.`} />
                </li>
              ))}
            </ul>
          )}
          <details className="rounded-lg border border-line p-3" open={o.packages.length === 0}>
            <summary className="cursor-pointer text-sm font-semibold">{o.packages.length ? 'Add or edit a package' : 'Add a package'}</summary>
            <div className="mt-3 space-y-3">
              <PackageForm />
              {o.packages.map((p) => <PackageForm key={p.id} pkg={p} />)}
            </div>
          </details>
          <p className="text-xs text-muted">
            Packages show on the website’s “Become a partner” page. A request only asks to join: approve it once the agreement is signed and the money has reached you. Earnings are a share of the real net profit (a loss month earns nothing), so never promise partners a fixed return.
          </p>
        </Card>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-bold">Withdrawal rules</h2>
        <Card className="p-4">
          <RulesForm rules={o.rules} />
        </Card>
      </section>
    </>
  );
}

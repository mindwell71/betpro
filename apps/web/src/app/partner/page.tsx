import Link from 'next/link';
import { redirect } from 'next/navigation';
import { formatUsd } from '@betpro/shared';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { PRIVATE_PAGE } from '@/lib/site';
import { PartnerWithdrawForm } from './withdraw-form';

export const metadata = { title: 'Partner dashboard', robots: PRIVATE_PAGE };

interface Dashboard {
  name: string;
  ownershipBp: number;
  packageName: string | null;
  capitalReturnable: boolean;
  maxDailyEarningsCents: number | null;
  earningsStart: string | null;
  earningsUntil: string | null;
  daysLeft: number | null;
  expired: boolean;
  investedCents: number;
  capitalReturnedCents: number;
  capitalInBusinessCents: number;
  pendingCapitalCents: number;
  capitalAvailableCents: number;
  nextUnlockOn: string | null;
  earnedCents: number;
  paidOutCents: number;
  pendingEarningsCents: number;
  earningsAvailableCents: number;
  earningsRequestsLeft: number;
  thisMonth: { netProfitCents: number; estimateCents: number; activeDays: number };
  today?: { day: string; estimateCents: number };
  thisMonthEarnedCents?: number;
  daily?: { day: string; profitCents: number; shareBp: number; shareCents: number; earnedCents: number }[];
  withdrawalDay?: number;
  lossToMakeUpCents: number;
  history: { month: string; netProfitCents: number; lossBroughtCents: number; activeDays: number; shareCents: number; earnedCents: number }[];
  requests: { id: number; kind: 'earnings' | 'capital'; amountCents: number; status: 'pending' | 'paid' | 'rejected'; payableOn: string; rejectReason: string | null; createdAt: string }[];
  rules: { earningsWithdrawalsPerMonth: number; capitalLockMonths: number; capitalNoticeDays: number; minWithdrawalCents: number };
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
const day = (d: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
const month = (m: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`));

function Tile({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId?: string }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4 dark:bg-white/5" data-testid={testId}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-xl font-black tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export default async function PartnerPage() {
  if (!(await getPlayer())) redirect('/login?next=/partner');
  const r = await apiCall<Dashboard>('/partner', { token: await getToken() });
  if (!r.ok) redirect('/partners');
  const d = r.data;
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 lg:px-0">
      <div>
        <h1 className="text-2xl font-black">Partner dashboard</h1>
        <p className="text-muted">
          {d.name}
          {d.packageName && <> · {d.packageName} package</>} · {pct(d.ownershipBp)} of the net profit
        </p>
      </div>

      {d.expired ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950" data-testid="partner-expired">
          <p className="font-bold">Your earning period ended on {d.earningsUntil ? day(d.earningsUntil) : ''}.</p>
          <p className="mt-1 text-sm">You earn nothing new until you subscribe again. Earnings you already have can still be withdrawn.</p>
          <Link href="/partners#packages-title" className="mt-3 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white">Subscribe again</Link>
        </div>
      ) : (
        <div className="rounded-xl border border-brand-600/30 bg-brand-50 p-4 text-sm dark:bg-white/5" data-testid="partner-period">
          Earning since {d.earningsStart ? day(d.earningsStart) : '–'}
          {d.earningsUntil ? <> until <b>{day(d.earningsUntil)}</b> ({d.daysLeft} day{d.daysLeft === 1 ? '' : 's'} left)</> : ' with no end date'}.
          {d.daysLeft != null && d.daysLeft <= 14 && <> <Link href="/partners#packages-title" className="font-semibold text-brand-700 underline">Renew now</Link> to keep earning.</>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Tile label="Earnings available" value={formatUsd(d.earningsAvailableCents)} testId="partner-available" hint={d.pendingEarningsCents ? `${formatUsd(d.pendingEarningsCents)} waiting to be paid` : undefined} />
        <Tile label="Total earned" value={formatUsd(d.earnedCents)} hint={`${formatUsd(d.paidOutCents)} paid to you`} />
        <Tile label="Today so far" value={formatUsd(d.today?.estimateCents ?? 0)} testId="partner-today" hint={`This month: ${formatUsd(d.thisMonthEarnedCents ?? 0)}`} />
        <Tile label="Invested" value={formatUsd(d.capitalInBusinessCents)} testId="partner-invested" hint={d.capitalReturnable ? (d.capitalAvailableCents > 0 ? `${formatUsd(d.capitalAvailableCents)} can be asked back` : d.nextUnlockOn ? `Can be asked back from ${day(d.nextUnlockOn)}` : undefined) : 'Not returned (your agreement)'} />
      </div>

      <section className="rounded-xl border border-line bg-white p-4 dark:bg-white/5">
        <h2 className="mb-3 text-lg font-bold">Ask for a withdrawal</h2>
        <PartnerWithdrawForm
          earningsCents={d.earningsAvailableCents}
          capitalCents={d.capitalAvailableCents}
          capitalReturnable={d.capitalReturnable}
          minCents={d.rules.minWithdrawalCents}
          earningsLeft={d.earningsRequestsLeft}
        />
        <h3 className="mt-4 text-sm font-bold">Withdrawal rules</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted" data-testid="partner-rules">
          <li>
            Earnings can be asked for {d.withdrawalDay ? `on the ${ordinal(d.withdrawalDay)} of each month` : d.rules.earningsWithdrawalsPerMonth === 1 ? 'once a month' : `${d.rules.earningsWithdrawalsPerMonth} times a month`}
            {d.earningsRequestsLeft === 0 ? ' (used this month)' : ''}.
          </li>
          {d.capitalReturnable ? (
            <>
              <li>Invested money can be asked back {d.rules.capitalLockMonths} months after it was invested.</li>
              <li>Invested money is paid {d.rules.capitalNoticeDays} days after you ask.</li>
            </>
          ) : (
            <li>Your agreement does not return the invested money.</li>
          )}
          <li>The smallest withdrawal is {formatUsd(d.rules.minWithdrawalCents)}.</li>
          {d.maxDailyEarningsCents != null && <li>You earn at most {formatUsd(d.maxDailyEarningsCents)} per day.</li>}
          <li>The owner pays you directly and marks the request paid.</li>
        </ul>
      </section>

      <section className="rounded-xl border border-line bg-white p-4 dark:bg-white/5">
        <h2 className="mb-1 text-lg font-bold">Daily earnings</h2>
        <p className="mb-3 text-xs text-muted">Each day, when it is over: your {pct(d.ownershipBp)} of that day&apos;s site profit{d.maxDailyEarningsCents != null ? `, at most ${formatUsd(d.maxDailyEarningsCents)} a day` : ''}. A day with a loss earns nothing.</p>
        {!d.daily || d.daily.length === 0 ? (
          <p className="text-sm text-muted">Your first day shows here once it is over.</p>
        ) : (
          <table className="w-full text-sm" aria-label="Daily earnings">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="py-2 pr-2">Day</th><th className="py-2 pr-2 text-right">Site profit</th><th className="py-2 text-right">You earned</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {d.daily.map((x) => (
                <tr key={x.day} data-testid="partner-day">
                  <td className="py-2 pr-2">{day(x.day)}</td>
                  <td className={`py-2 pr-2 text-right tabular-nums ${x.profitCents < 0 ? 'text-red-600' : ''}`}>{formatUsd(x.profitCents)}</td>
                  <td className="py-2 text-right font-bold tabular-nums">{formatUsd(x.earnedCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {d.history.length > 0 && (
      <section className="rounded-xl border border-line bg-white p-4 dark:bg-white/5">
        <h2 className="mb-3 text-lg font-bold">Earlier monthly earnings</h2>
        {(
          <table className="w-full text-sm" aria-label="Monthly earnings">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="py-2 pr-2">Month</th><th className="py-2 pr-2 text-right">Company net profit</th><th className="py-2 text-right">You earned</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {d.history.map((h) => (
                <tr key={h.month}>
                  <td className="py-2 pr-2">{month(h.month)}{h.activeDays === 0 && <span className="block text-xs text-muted">Outside your earning period</span>}</td>
                  <td className={`py-2 pr-2 text-right tabular-nums ${h.netProfitCents < 0 ? 'text-red-600' : ''}`}>{formatUsd(h.netProfitCents)}</td>
                  <td className="py-2 text-right font-bold tabular-nums">{formatUsd(h.earnedCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      )}

      {d.requests.length > 0 && (
        <section className="rounded-xl border border-line bg-white p-4 dark:bg-white/5">
          <h2 className="mb-3 text-lg font-bold">Your requests</h2>
          <ul className="divide-y divide-line text-sm">
            {d.requests.map((w) => (
              <li key={w.id} className="flex items-start justify-between gap-2 py-2" data-testid="partner-request-row">
                <span>
                  <b>{w.kind === 'earnings' ? 'Earnings' : 'Invested money'}</b> · {formatUsd(w.amountCents)}
                  <span className="block text-xs text-muted">{w.status === 'pending' ? `Can be paid from ${day(w.payableOn)}` : w.status === 'rejected' ? `Not approved: ${w.rejectReason}` : 'Paid'}</span>
                </span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${w.status === 'paid' ? 'bg-green-100 text-green-800' : w.status === 'rejected' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-900'}`}>{w.status === 'pending' ? 'Waiting' : w.status === 'paid' ? 'Paid' : 'Rejected'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="text-xs text-muted">Earnings are your share of BetProStar’s real daily site profit (betting and casino profit after bonuses and agents). They are not guaranteed: a day with a loss earns nothing.</p>
    </div>
  );
}

import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { CalendarClock, Lock, Target, Users, Wallet } from 'lucide-react';
import { formatUsd } from '@betpro/shared';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { CopyLink } from '@/components/agent/copy-link';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Worker dashboard', robots: PRIVATE_PAGE };

interface TargetView {
  id: string;
  metric: 'signups' | 'depositing_signups' | 'deposit_volume';
  label: string;
  minDepositCents: number;
  tiers: { target: number; rewardCents: number }[];
  value: number;
  level: number;
  earnedCents: number;
  next: { target: number; rewardCents: number; toGo: number } | null;
}
interface Dashboard {
  worker: { position: string; positionLabel: string; displayName: string; code: string; active: boolean; since: string };
  month: string;
  monthEndsAt: string;
  targets: TargetView[];
  thisMonthCents: number;
  lockedCents: number;
  paidCents: number;
  customers: number;
  nextReleaseAt: string;
  history: { id: number; month: string; label: string; metric: string; value: number; level: number; amountCents: number; releasedAt: string | null }[];
}

const TZ = process.env.REPORTS_TIMEZONE ?? 'Africa/Harare';
const monthName = (m: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`));
const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(iso));
const money = (metric: string) => metric === 'deposit_volume';
const show = (metric: string, v: number) => (money(metric) ? formatUsd(v) : v.toLocaleString('en-US'));

function Tile({ icon, label, value, hint, testId }: { icon: React.ReactNode; label: string; value: string; hint?: string; testId?: string }) {
  return (
    <div className="rounded-xl border border-line bg-white p-3.5 dark:bg-white/5" data-testid={testId}>
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted">
        {icon}
        {label}
      </p>
      <p className="mt-1 text-xl font-black tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

function TargetCard({ t }: { t: TargetView }) {
  const top = t.tiers[t.tiers.length - 1]?.target ?? 1;
  const pct = Math.min(100, Math.round((t.value / top) * 100));
  return (
    <li className="rounded-xl border border-line bg-white p-4 dark:bg-white/5" data-testid="worker-target">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-black">{t.label}</p>
          {t.metric === 'depositing_signups' && t.minDepositCents > 0 && <p className="text-xs text-muted">Each customer must deposit at least {formatUsd(t.minDepositCents)} this month.</p>}
        </div>
        <p className="shrink-0 text-right">
          <span className="block text-2xl font-black tabular-nums text-brand-600" data-testid="target-value">
            {show(t.metric, t.value)}
          </span>
          <span className="text-[11px] text-muted">this month</span>
        </p>
      </div>
      <div className="relative mt-3 h-2.5 overflow-hidden rounded-full bg-line" aria-hidden>
        <div className="h-full rounded-full bg-gradient-to-r from-brand-600 to-go-600" style={{ width: `${pct}%` }} />
      </div>
      <ol className="mt-3 grid grid-cols-3 gap-1.5 text-center text-xs">
        {t.tiers.map((x, i) => {
          // Only the highest level reached pays. Levels below it are passed: locked, they pay nothing more.
          const current = i + 1 === t.level;
          const passed = i + 1 < t.level;
          return (
            <li
              key={i}
              data-testid={current ? 'level-current' : passed ? 'level-passed' : 'level-open'}
              className={`rounded-lg px-1.5 py-1.5 ring-1 ${current ? 'bg-go-600 text-white ring-go-600' : passed ? 'bg-surface text-muted ring-line' : 'bg-surface ring-line'}`}
            >
              <span className="block font-black">{passed ? '🔐 ' : ''}Level {i + 1}</span>
              <span className="block tabular-nums">{show(t.metric, x.target)}</span>
              <span className={`block font-black tabular-nums ${passed ? 'line-through' : ''}`}>{formatUsd(x.rewardCents)}</span>
              {current && <span className="block text-[10px] font-bold uppercase">You earn this</span>}
              {passed && <span className="block text-[10px] font-bold uppercase">Passed</span>}
            </li>
          );
        })}
      </ol>
      <p className="mt-2.5 text-sm" data-testid="target-next">
        {t.next ? (
          <>
            <b>{show(t.metric, t.next.toGo)}</b> more to reach <b>{formatUsd(t.next.rewardCents)}</b>.
          </>
        ) : (
          <b className="text-go-600">Top level reached: {formatUsd(t.earnedCents)} 🎉</b>
        )}
        {t.level > 0 && t.next && <span className="text-muted"> You have {formatUsd(t.earnedCents)} so far.</span>}
      </p>
    </li>
  );
}

export default async function WorkerPage() {
  if (!(await getPlayer())) redirect('/login?next=/worker');
  const r = await apiCall<Dashboard>('/worker', { token: await getToken() });
  if (!r.ok) redirect('/careers');
  const d = r.data;
  const h = await headers();
  const origin =
    (process.env.REFERRAL_LINK_BASE || process.env.PUBLIC_SITE_URL)?.replace(/\/$/, '') ||
    `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('x-forwarded-host') ?? h.get('host')}`;
  const link = `${origin}/r/${d.worker.code}`;
  const months = [...new Set(d.history.map((x) => x.month))];

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-3 py-5 lg:px-0">
      <section className="rounded-2xl bg-gradient-to-br from-brand-600 to-[#0b2a7a] p-5 text-white shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-white/70">@ Worker dashboard</p>
        <h1 className="mt-1 text-2xl font-black">{d.worker.displayName}</h1>
        <p className="text-sm text-white/80" data-testid="worker-position">
          {d.worker.positionLabel} since {new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }).format(new Date(d.worker.since))}
        </p>
        {!d.worker.active && <p className="mt-2 rounded-lg bg-red-500/25 px-3 py-2 text-sm">Your worker account is paused, so your link is not counting new customers. Please contact support.</p>}
        <p className="mb-1.5 mt-3 text-xs font-semibold uppercase tracking-wide text-white/60">Your link: customers who sign up with it count for you</p>
        <CopyLink url={link} />
      </section>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Tile icon={<Lock className="size-3.5" />} label="Locked salary" value={formatUsd(d.lockedCents)} hint={`Paid ${when(d.nextReleaseAt)}`} testId="worker-locked" />
        <Tile icon={<Target className="size-3.5" />} label="Earned this month" value={formatUsd(d.thisMonthCents)} hint={`So far in ${monthName(d.month)}`} testId="worker-month" />
        <Tile icon={<Wallet className="size-3.5" />} label="Paid to you" value={formatUsd(d.paidCents)} hint="Into your balance" testId="worker-paid" />
        <Tile icon={<Users className="size-3.5" />} label="Your customers" value={d.customers.toLocaleString('en-US')} hint="Signed up with your link" />
      </div>

      <section>
        <h2 className="mb-2 flex items-center gap-1.5 text-sm font-black uppercase tracking-wide text-muted">
          <span className="text-go-600">@</span> Targets for {monthName(d.month)}
        </h2>
        <ul className="space-y-2.5">
          {d.targets.map((t) => (
            <TargetCard key={t.id} t={t} />
          ))}
        </ul>
      </section>

      <section className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-white/5">
        <h2 className="mb-1.5 flex items-center gap-1.5 font-black">
          <CalendarClock className="size-4 text-brand-600" aria-hidden /> How you are paid
        </h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>Each target pays only the highest level you reach in the month, not every level: levels you pass are locked 🔐 and replaced by the higher one. Below level 1 it pays nothing.</li>
          <li>When the month ends, your pay goes into your <b>locked salary</b> automatically.</li>
          <li>Locked salary is paid into your main balance every <b>Monday at 08:00</b>. You can then withdraw it.</li>
          <li>Only customers who sign up with your link and verify their phone count.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-2 flex items-center gap-1.5 text-sm font-black uppercase tracking-wide text-muted">
          <span className="text-go-600">@</span> Salary history
        </h2>
        {months.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">Your first salary is worked out when {monthName(d.month)} ends.</p>
        ) : (
          <ul className="space-y-2">
            {months.map((m) => {
              const rows = d.history.filter((x) => x.month === m);
              const total = rows.reduce((a, x) => a + x.amountCents, 0);
              const locked = rows.some((x) => x.amountCents > 0 && !x.releasedAt);
              return (
                <li key={m} className="rounded-xl border border-line bg-white p-3.5 dark:bg-white/5" data-testid="worker-history">
                  <div className="flex items-center justify-between">
                    <p className="font-black">{monthName(m)}</p>
                    <p className="font-black tabular-nums">
                      {formatUsd(total)}{' '}
                      <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] ${locked ? 'bg-amber-100 text-amber-800' : total > 0 ? 'bg-go-600 text-white' : 'bg-surface text-muted'}`}>
                        {locked ? 'Locked' : total > 0 ? 'Paid' : 'Not reached'}
                      </span>
                    </p>
                  </div>
                  <ul className="mt-1.5 space-y-0.5 text-xs text-muted">
                    {rows.map((x) => (
                      <li key={x.id} className="flex justify-between gap-2">
                        <span>
                          {x.label}: {show(x.metric, x.value)}
                        </span>
                        <span className="shrink-0 tabular-nums">{x.level > 0 ? `Level ${x.level} · ${formatUsd(x.amountCents)}` : '—'}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <p className="text-center text-xs text-muted">
        Questions about your targets? <Link href="/chat/support" className="font-bold text-brand-600 underline">Ask support</Link>
      </p>
    </div>
  );
}

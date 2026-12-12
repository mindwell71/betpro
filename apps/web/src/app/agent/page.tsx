import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Banknote, ChevronRight, MousePointerClick, Percent, Ticket, Trophy, UserPlus, Wallet } from 'lucide-react';
import { formatUsd, PERIOD_LABELS } from '@betpro/shared';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { AgentCompetitions, type AgentCompetitionView } from '@/components/agent/competitions';
import { periodQuery, readPeriod, type AgentLevelsProgress, type AgentProfile, type AgentStats, type CustomersPage, type Metric } from '@/lib/agent';
import { PeriodPicker } from '@/components/agent/period-picker';
import { CopyLink } from '@/components/agent/copy-link';
import { PRIVATE_PAGE } from '@/lib/site';
import { AgentAccountCard, type AgentAccount } from './agent-account';

export const metadata = { title: 'Agent dashboard', robots: PRIVATE_PAGE };

/** API money values are US cents. */
const money = (cents: number) => formatUsd(cents);
const whole = (n: number) => n.toLocaleString('en-US');

function StatCard({ label, metric, icon: Icon, tone, format = whole, note }: { label: string; metric: Metric; icon: typeof Wallet; tone: string; format?: (n: number) => string; note?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-3">
      <div className="flex items-center gap-2">
        <span className={`grid size-8 place-items-center rounded-lg ${tone}`}><Icon className="size-4.5" aria-hidden /></span>
        <span className="text-xs font-semibold text-muted">{label}</span>
      </div>
      <p className="mt-2 text-2xl font-bold tabular-nums" data-testid={`stat-${label}`}>{format(metric.value)}</p>
      {!metric.available && <p className="mt-0.5 text-[11px] leading-tight text-muted">{note ?? 'Starts when this goes live'}</p>}
    </div>
  );
}

export default async function AgentDashboard({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const player = await getPlayer();
  if (!player) redirect('/login?next=/agent');
  if (!player.isAgent) redirect('/account');
  const token = (await getToken())!;
  const sp = await searchParams;
  const period = readPeriod(sp);
  const page = Math.max(1, Number(sp.page) || 1);

  const needsDates = period.period === 'custom' && (!period.from || !period.to);
  const [profile, stats, customers, comps, account] = await Promise.all([
    apiCall<AgentProfile>('/agent', { token }),
    needsDates ? null : apiCall<AgentStats>(`/agent/stats?${periodQuery(period)}`, { token }),
    needsDates ? null : apiCall<CustomersPage>(`/agent/customers?${periodQuery(period, { page: String(page), pageSize: '20' })}`, { token }),
    apiCall<{ data: AgentCompetitionView[] }>('/agent/competitions', { token }),
    apiCall<AgentAccount>('/agent/account', { token }),
  ]);
  if (!profile.ok) redirect('/account');

  const h = await headers();
  // REFERRAL_LINK_BASE is an optional neutral domain for agent links (e.g. https://join-now.co).
  // Otherwise PUBLIC_SITE_URL is used; the request host is only a development fallback.
  const origin =
    (process.env.REFERRAL_LINK_BASE || process.env.PUBLIC_SITE_URL)?.replace(/\/$/, '') ||
    `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('x-forwarded-host') ?? h.get('host')}`;
  const link = `${origin}/r/${profile.data.code}`;
  const s = stats?.ok ? stats.data : null;
  const rangeLabel = s?.period.fromDate ? (s.period.fromDate === s.period.toDate ? s.period.fromDate : `${s.period.fromDate} → ${s.period.toDate}`) : 'Since you joined';

  return (
    <div className="space-y-4 px-4 pt-4 lg:px-0 lg:pt-0">
      <section className="rounded-3xl bg-navy-900 p-4 text-white">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-xl font-bold">Agent dashboard</h1>
          <span className="text-sm text-white/70">{profile.data.displayName}</span>
        </div>
        {profile.data.status === 'suspended' && (
          <p className="mt-2 rounded-lg bg-red-500/20 px-3 py-2 text-sm">Your agent account is suspended, so your link is not counting new visitors. Please contact support.</p>
        )}
        <div className="mt-3 rounded-xl bg-white/5 p-3 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-white/60">You earn</p>
          <ul className="mt-1 space-y-0.5">
            <li>💵 {profile.data.planText.firstDeposit}</li>
            <li>🎟️ {profile.data.planText.tickets}</li>
          </ul>
        </div>
        {profile.data.levels && <LevelsCard p={profile.data.levels} />}
        <p className="mb-1.5 mt-3 text-xs font-semibold uppercase tracking-wide text-white/60">Your referral link</p>
        <CopyLink url={link} />
      </section>

      {sp.welcome === '1' && (
        <p role="status" className="rounded-2xl bg-green-50 p-4 text-sm text-green-800 ring-1 ring-green-200">You are now a BetProStar agent. Share your link below: your commission goes into your locked agent account and is released to your wallet every Wednesday at 12:00.</p>
      )}
      {account.ok && <AgentAccountCard account={account.data} timeZone={s?.period.timeZone ?? 'Africa/Harare'} />}

      <PeriodPicker active={period.period} from={period.from} to={period.to} basePath="/agent" />

      {needsDates ? (
        <p className="rounded-2xl bg-white p-4 text-sm text-muted ring-1 ring-line">Choose a start and end date, then tap Show.</p>
      ) : !s ? (
        <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{stats && !stats.ok ? stats.message : 'Could not load your numbers.'}</p>
      ) : (
        <>
          <p className="text-xs text-muted">{PERIOD_LABELS[s.period.preset]} · {rangeLabel} · times in {s.period.timeZone.replace('_', ' ')}</p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <StatCard label="Balance" metric={s.balance} icon={Wallet} tone="bg-green-50 text-green-700" format={money} note="Starts when wallets go live" />
            <StatCard label="Clicks" metric={s.clicks} icon={MousePointerClick} tone="bg-blue-50 text-blue-700" />
            <StatCard label="Sign ups" metric={s.signups} icon={UserPlus} tone="bg-indigo-50 text-indigo-700" />
            <StatCard label="Deposited" metric={s.deposited} icon={Banknote} tone="bg-emerald-50 text-emerald-700" format={money} note="Starts when deposits go live" />
            <StatCard label="Commission" metric={s.commission} icon={Percent} tone="bg-amber-50 text-amber-700" format={money} note="Starts when deposits & betting go live" />
            <StatCard label="Tickets played" metric={s.ticketsPlayed} icon={Ticket} tone="bg-sky-50 text-sky-700" note="Starts when betting goes live" />
            <StatCard label="Tickets won" metric={s.ticketsWon} icon={Trophy} tone="bg-pink-50 text-pink-700" note="Starts when betting goes live" />
            <StatCard label="All customers" metric={s.totalCustomers} icon={UserPlus} tone="bg-violet-50 text-violet-700" note="" />
          </div>
          {s.commission.available && (
            <p className="text-xs text-muted">
              Commission: {money(s.commissionFirstDeposit.value)} from first deposits · {money(s.commissionTickets.value)} from tickets
              {s.commissionCompetitions.value > 0 && <> · {money(s.commissionCompetitions.value)} from competitions</>}
              <span className="block">Only real-money tickets earn commission: tickets played with free bets or bonus money don&apos;t.</span>
            </p>
          )}
          {s.unverifiedSignups.value > 0 && (
            <p className="text-xs text-muted">+{s.unverifiedSignups.value} more started signing up but haven&apos;t verified their phone yet.</p>
          )}
        </>
      )}

      {comps.ok && <AgentCompetitions items={comps.data.data} />}

      {customers?.ok && (
        <section className="overflow-hidden rounded-2xl border border-line bg-white">
          <h2 className="flex items-center justify-between border-b border-line px-4 py-3 font-bold">
            Customers <span className="text-sm font-normal text-muted">{customers.data.total} joined in this period</span>
          </h2>
          {customers.data.data.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted">No customers joined in this period. Share your link to invite players.</p>
          ) : (
            <ul className="divide-y divide-line">
              {customers.data.data.map((c) => (
                <li key={c.id}>
                  <Link href={`/agent/customers/${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{c.name ?? 'Unnamed player'}</p>
                      <p className="text-xs text-muted">
                        {c.maskedPhone} · joined {new Date(c.joinedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                        {!c.verified && <span className="ml-1 font-semibold text-amber-700">· not verified</span>}
                      </p>
                    </div>
                    <span className="text-right text-xs text-muted">
                      <span className="block font-semibold text-ink">{c.ticketsPlayed} tickets</span>
                      View tickets
                    </span>
                    <ChevronRight className="size-4 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {customers.data.total > customers.data.pageSize && (
            <div className="flex justify-between border-t border-line px-4 py-2 text-sm">
              {page > 1 ? <Link href={`/agent?${periodQuery(period, { page: String(page - 1) })}`} className="font-semibold text-brand-600">Previous</Link> : <span />}
              {page * customers.data.pageSize < customers.data.total && <Link href={`/agent?${periodQuery(period, { page: String(page + 1) })}`} className="font-semibold text-brand-600">Next</Link>}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

const pctOf = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

/** Commission levels by sign-ups: the agent's level, and what the next one unlocks. */
function LevelsCard({ p }: { p: AgentLevelsProgress }) {
  const target = p.next?.minSignups ?? p.current.minSignups;
  const fromHere = p.current.minSignups;
  const pct = p.next ? Math.min(100, Math.round(((p.signups - fromHere) / Math.max(1, target - fromHere)) * 100)) : 100;
  return (
    <section aria-label="Commission level" className="mt-3 rounded-xl bg-white/5 p-3 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-white/60">Your level</p>
        <p className="font-bold">
          Level {p.level} · {p.signups} sign-up{p.signups === 1 ? '' : 's'}
        </p>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Progress to the next level" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-amber-400" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-white/80">
        {p.next
          ? `${p.next.signupsLeft} more sign-up${p.next.signupsLeft === 1 ? '' : 's'} unlock level ${p.next.level}: ${pctOf(p.next.firstDepositRateBp)} of first deposits and ${pctOf(p.next.ticketStakeRateBp)} of every ticket.`
          : 'You have reached the top level.'}
        {p.depositedOnly ? ' Only sign-ups who have deposited count.' : ''}
      </p>
      <ul className="mt-2 grid gap-1 text-xs text-white/70">
        {p.levels.map((l, i) => (
          <li key={i} className={i + 1 === p.level ? 'font-bold text-white' : ''}>
            Level {i + 1} ({l.minSignups}+ sign-ups): {pctOf(l.firstDepositRateBp)} first deposit · {pctOf(l.ticketStakeRateBp)} tickets{i + 1 === p.level ? ' ← you' : ''}
          </li>
        ))}
      </ul>
    </section>
  );
}

import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Check, Crown, Flame } from 'lucide-react';
import { formatUsd } from '@betpro/shared';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'VIP & daily rewards', robots: PRIVATE_PAGE };

interface Rewards {
  vip: {
    enabled: boolean;
    reward: 'cash' | 'free_bet';
    levels: { name: string; minWeeklyStakeCents: number; cashbackPercent: number; maxCashbackCents: number }[];
    weekStakesCents: number;
    level: string | null;
    levelIndex: number;
    expectedCashbackCents: number;
    next: { name: string; neededCents: number } | null;
    weekEndsAt: string;
    history: { weekStart: string; level: string; stakesCents: number; amountCents: number; reward: string }[];
  };
  streak: {
    enabled: boolean;
    minStakeCents: number;
    dayRewardsCents: number[];
    current: number;
    playedToday: boolean;
    nextRewardCents: number;
    history: { day: string; streakDay: number; amountCents: number }[];
  };
}

const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }).format(new Date(iso));
const day = (d: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
const pct = (v: number) => `${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

export default async function RewardsPage() {
  if (!(await getPlayer())) redirect('/login?next=/rewards');
  const r = await apiCall<Rewards>('/rewards', { token: await getToken() });
  if (!r.ok) return <p role="alert" className="m-4 rounded-2xl bg-red-50 p-4 text-sm text-red-700">{r.message}</p>;
  const { vip, streak } = r.data;
  const nextLevel = vip.levels[vip.levelIndex + 1];
  const progress = nextLevel ? Math.min(100, Math.round((vip.weekStakesCents / nextLevel.minWeeklyStakeCents) * 100)) : 100;
  const cycle = streak.dayRewardsCents.length;

  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pt-4 lg:px-0">
      <h1 className="text-2xl font-black">VIP &amp; daily rewards</h1>
      {!vip.enabled && !streak.enabled && <p className="rounded-2xl bg-white p-4 text-sm text-muted ring-1 ring-line">Rewards are not running at the moment. Check back soon.</p>}

      {vip.enabled && (
        <section aria-label="VIP cashback" data-testid="vip-card" className="rounded-3xl bg-gradient-to-br from-amber-500 to-orange-700 p-5 text-white shadow">
          <p className="flex items-center gap-2 text-sm font-semibold text-white/85"><Crown className="size-4" aria-hidden /> VIP level this week</p>
          <p className="mt-1 text-3xl font-black" data-testid="vip-level">{vip.level ?? 'No level yet'}</p>
          <p className="mt-1 text-sm text-white/90">
            You have staked <b className="tabular-nums">{formatUsd(vip.weekStakesCents)}</b> this week.
            {vip.level ? <> Cashback so far: <b className="tabular-nums">{formatUsd(vip.expectedCashbackCents)}</b>{vip.reward === 'free_bet' ? ' as a free bet' : ''}.</> : null}
          </p>
          {vip.next && (
            <>
              <div className="mt-3 h-3 overflow-hidden rounded-full bg-white/25" role="progressbar" aria-label="Progress to the next level" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-white" style={{ width: `${progress}%` }} />
              </div>
              <p className="mt-1 text-sm text-white/90">Stake {formatUsd(vip.next.neededCents)} more this week to reach <b>{vip.next.name}</b>.</p>
            </>
          )}
          <p className="mt-3 text-xs text-white/80">Paid automatically after the week ends ({when(vip.weekEndsAt)}). Only bets with your own money count, not free bets or bonus tickets.</p>
        </section>
      )}

      {vip.enabled && (
        <section aria-label="VIP levels" className="overflow-hidden rounded-2xl bg-white ring-1 ring-line">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-bold uppercase text-muted">
              <tr><th className="px-3 py-2">Level</th><th className="px-3 py-2">Stake per week</th><th className="px-3 py-2 text-right">Cashback</th></tr>
            </thead>
            <tbody>
              {vip.levels.map((l, i) => (
                <tr key={l.name} className={`border-t border-line font-bold text-ink ${i === vip.levelIndex ? 'bg-amber-50' : ''}`}>
                  <td className="px-3 py-2">{i === vip.levelIndex && <Check className="mr-1 inline size-4 text-amber-600" aria-label="Your level" />}{l.name}</td>
                  <td className="px-3 py-2 tabular-nums">{formatUsd(l.minWeeklyStakeCents)}+</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pct(l.cashbackPercent)}{l.maxCashbackCents > 0 ? <span className="block text-xs font-normal text-muted">up to {formatUsd(l.maxCashbackCents)}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {streak.enabled && (
        <section aria-label="Daily streak" data-testid="streak-card" className="rounded-2xl bg-white p-4 ring-1 ring-line">
          <p className="flex items-center gap-2 font-bold"><Flame className="size-5 text-orange-500" aria-hidden /> Daily streak: <span data-testid="streak-days">{streak.current} day{streak.current === 1 ? '' : 's'}</span></p>
          <p className="mt-1 text-sm text-muted">
            Place a ticket of at least {formatUsd(streak.minStakeCents)} with your own money every day. Each day in a row gives a free bet; missing a day starts again from day 1.
          </p>
          <ol className="mt-3 grid grid-cols-7 gap-1.5">
            {streak.dayRewardsCents.map((c, i) => {
              const dayNo = i + 1;
              const pos = streak.current === 0 ? 0 : ((streak.current - 1) % cycle) + 1;
              const done = dayNo <= pos;
              return (
                <li key={i} className={`rounded-xl p-1.5 text-center text-xs font-bold ${done ? 'bg-orange-500 text-white' : 'bg-slate-100 text-ink'}`}>
                  <span className="block">Day {dayNo}{i === cycle - 1 ? '+' : ''}</span>
                  <span className="block tabular-nums">{c > 0 ? formatUsd(c) : '—'}</span>
                </li>
              );
            })}
          </ol>
          <p className="mt-3 text-sm font-semibold">
            {streak.playedToday ? `Done for today. Play tomorrow for ${streak.nextRewardCents > 0 ? `a ${formatUsd(streak.nextRewardCents)} free bet` : 'day ' + (streak.current + 1)}.` : `Play today to get ${streak.nextRewardCents > 0 ? `a ${formatUsd(streak.nextRewardCents)} free bet` : 'your next streak day'}.`}
          </p>
          {streak.playedToday ? null : <Link href="/" className="mt-3 inline-block rounded-full bg-brand-600 px-5 py-2 text-sm font-bold text-white">Place a ticket</Link>}
        </section>
      )}

      {(vip.history.length > 0 || streak.history.some((h) => h.amountCents > 0)) && (
        <section aria-label="Rewards received" className="rounded-2xl bg-white p-4 ring-1 ring-line">
          <h2 className="mb-2 text-sm font-bold text-muted">Rewards received</h2>
          <ul className="divide-y divide-line text-sm">
            {vip.history.map((h) => (
              <li key={`v${h.weekStart}`} className="flex justify-between py-2"><span>VIP {h.level} cashback, week of {day(h.weekStart)}</span><b className="tabular-nums">{formatUsd(h.amountCents)}{h.reward === 'free_bet' ? ' free bet' : ''}</b></li>
            ))}
            {streak.history.filter((h) => h.amountCents > 0).map((h) => (
              <li key={`s${h.day}`} className="flex justify-between py-2"><span>Day {h.streakDay} streak, {day(h.day)}</span><b className="tabular-nums">{formatUsd(h.amountCents)} free bet</b></li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">Free bets are on your bet slip under “Free bets”.</p>
        </section>
      )}
    </div>
  );
}

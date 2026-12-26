import { Medal } from 'lucide-react';
import { formatUsd } from '@betpro/shared';

export interface AgentCompetitionView {
  id: number; name: string; description: string | null; metric: 'signups' | 'first_deposits' | 'deposit_volume' | 'stake_volume' | 'depositing_signups'; minDepositCents?: number;
  startsAt: string; endsAt: string; status: 'upcoming' | 'running' | 'ended';
  tiers: { level: number; target: number; rewardCents: number; reached: boolean }[];
  myProgress: number; myRank: number | null; agents: number; earnedCents: number;
  leaderboard: { rank: number; progress: number; isMe: boolean }[];
  /** The owner's "Target to beat" (not an agent). */
  target?: { value: number; required: boolean; reached: boolean; toGo: number } | null;
}

const UNIT = { signups: 'sign ups', first_deposits: 'first deposits', deposit_volume: 'customer deposits', stake_volume: 'customer stakes', depositing_signups: 'sign ups who deposited' } as const;
const isMoney = (m: AgentCompetitionView['metric']) => m === 'deposit_volume' || m === 'stake_volume';

export function AgentCompetitions({ items }: { items: AgentCompetitionView[] }) {
  if (items.length === 0) return null;
  const date = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }).format(new Date(iso));
  return (
    <section className="space-y-2.5" aria-labelledby="comp-title">
      <h2 id="comp-title" className="flex items-center gap-2 font-bold"><Medal className="size-5 text-amber-600" aria-hidden /> Competitions</h2>
      {items.map((c) => {
        const fmt = (n: number) => (isMoney(c.metric) ? formatUsd(n) : String(n));
        const next = c.tiers.find((t) => !t.reached);
        const top = c.tiers.at(-1)!.target;
        return (
          <article key={c.id} className="rounded-2xl bg-white p-4 ring-1 ring-line">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-bold">{c.name}</h3>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${c.status === 'running' ? 'bg-green-100 text-green-800' : c.status === 'upcoming' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                {c.status === 'running' ? `Ends ${date(c.endsAt)}` : c.status === 'upcoming' ? `Starts ${date(c.startsAt)}` : 'Ended'}
              </span>
            </div>
            {c.description && <p className="text-sm text-muted">{c.description}</p>}
            {c.metric === 'depositing_signups' && c.minDepositCents ? (
              <p className="text-sm text-muted">A sign-up counts once they deposit at least {formatUsd(c.minDepositCents)} in total during the competition.</p>
            ) : null}
            <p className="mt-2 text-sm">
              You: <b>{fmt(c.myProgress)}</b> {UNIT[c.metric]}
              {c.myRank && c.status !== 'upcoming' && <> · position <b>{c.myRank}</b> of {c.agents}</>}
              {c.earnedCents > 0 && <> · earned <b className="text-green-700">{formatUsd(c.earnedCents)}</b></>}
            </p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface" role="progressbar" aria-valuemin={0} aria-valuemax={top} aria-valuenow={Math.min(c.myProgress, top)} aria-label={`Progress in ${c.name}`}>
              <div className="h-full rounded-full bg-go-600" style={{ width: `${Math.min(100, (c.myProgress / top) * 100)}%` }} />
            </div>
            <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {c.tiers.map((t) => (
                <li key={t.level} className={`rounded-lg px-2 py-1 ${t.reached ? 'bg-green-100 text-green-800' : 'bg-surface'}`}>
                  {t.reached ? '✓ ' : ''}{fmt(t.target)} → {formatUsd(t.rewardCents)}
                </li>
              ))}
            </ul>
            {next && c.status === 'running' && (
              <p className="mt-2 text-xs text-muted">{fmt(Math.max(0, next.target - c.myProgress))} more {UNIT[c.metric]} to earn {formatUsd(next.rewardCents)}.</p>
            )}
            {c.target && c.status !== 'ended' && (
              <p className={`mt-2 rounded-lg px-3 py-2 text-sm ${c.target.reached ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`} data-testid="comp-target-note">
                {c.target.reached ? (
                  <>✓ You passed the target to beat ({fmt(c.target.value)}).</>
                ) : (
                  <>
                    🎯 Target to beat: <b>{fmt(c.target.value)}</b> {UNIT[c.metric]} · {fmt(c.target.toGo)} more to go.
                    {c.target.required && ' Prizes are only paid to agents who reach it.'}
                  </>
                )}
              </p>
            )}
            {(c.leaderboard.length > 0 || c.target) && c.status !== 'upcoming' && (
              <ol className="mt-3 divide-y divide-line rounded-xl ring-1 ring-line text-sm" aria-label={`Leaderboard: ${c.name}`}>
                {/* The target sits where its number places it among the agents. It is not an agent and has no position. */}
                {[
                  ...c.leaderboard.map((r) => ({ kind: 'agent' as const, ...r })),
                  ...(c.target ? [{ kind: 'target' as const, rank: 0, progress: c.target.value, isMe: false }] : []),
                ]
                  .sort((a, b) => b.progress - a.progress || (a.kind === 'target' ? -1 : 1))
                  .map((r) =>
                    r.kind === 'target' ? (
                      <li key="target" data-testid="comp-target" className="flex justify-between bg-amber-50 px-3 py-1.5 font-bold text-amber-900">
                        <span>🎯 Target to beat</span>
                        <span className="tabular-nums">{fmt(r.progress)}</span>
                      </li>
                    ) : (
                      <li key={r.rank} className={`flex justify-between px-3 py-1.5 ${r.isMe ? 'bg-brand-50 font-bold' : ''}`}>
                        <span>{r.rank}. {r.isMe ? 'You' : `Agent ${r.rank}`}</span>
                        <span className="tabular-nums">{fmt(r.progress)}</span>
                      </li>
                    ),
                  )}
              </ol>
            )}
          </article>
        );
      })}
    </section>
  );
}

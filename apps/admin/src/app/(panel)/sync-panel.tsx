import { runSyncAction } from '../actions';
import { ActionButton } from '@/components/action-button';
import { Card } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export interface SyncStatus {
  configured: boolean;
  dailyLimit: number;
  usedToday: number;
  dayStartedAt: string;
  nextResetAt: string;
  jobs: { job: string; share: number; usedToday: number; lastOkAt: string | null }[];
  runs: { job: string; startedAt: string; ok: boolean | null; requests: number; error: string | null }[];
  cleanup: { finishedAt: string | null; ok: boolean | null; summary: Record<string, number> | null; error: string | null } | null;
  leagues?: { finishedAt: string | null; ok: boolean | null; summary: Record<string, number> | null; error: string | null } | null;
}

const CLEANUP_TEXT = (s: Record<string, number>) =>
  `${s.staleMatches ?? 0} stale, ${s.frozenMatches ?? 0} frozen, ${s.deletedMatches ?? 0} old matches removed`;

const LABELS: Record<string, string> = {
  live_odds: 'Live odds',
  live_scores: 'Live scores',
  results: 'Results & settlement',
  odds_near: 'Odds today + tomorrow',
  odds_far: 'Odds later days',
  fixtures: 'Fixtures',
};

export function SyncPanel({ s, writable }: { s: SyncStatus; writable: boolean }) {
  const pct = Math.min(100, Math.round((s.usedToday / s.dailyLimit) * 100));
  const lastError = s.runs.find((r) => r.ok === false);
  return (
    <Card className="p-4 lg:col-span-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-bold">Sports data (API-Football)</h2>
        <span className={`text-sm font-semibold ${s.configured ? 'text-green-700' : 'text-amber-700'}`}>{s.configured ? 'Connected' : 'No API key set'}</span>
      </div>
      <div className="mt-3">
        <div className="flex justify-between text-sm">
          <span>
            Requests today: <span className="font-bold tabular-nums">{s.usedToday.toLocaleString()}</span> / {s.dailyLimit.toLocaleString()}
          </span>
          <span className="text-muted">
            Resets <LocalTime iso={s.nextResetAt} /> (02:00 CAT)
          </span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Daily requests used">
          <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <table className="mt-3 w-full text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-muted">
          <tr><th className="py-1.5">Job</th><th className="py-1.5">Used today</th><th className="py-1.5">Daily share</th><th className="py-1.5">Last success</th><th /></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {s.jobs.map((j) => (
            <tr key={j.job}>
              <td className="py-1.5 font-medium">{LABELS[j.job] ?? j.job}</td>
              <td className="py-1.5 tabular-nums">{j.usedToday.toLocaleString()}</td>
              <td className="py-1.5 tabular-nums text-muted">{j.share.toLocaleString()}</td>
              <td className="py-1.5 text-xs text-muted">{j.lastOkAt ? <LocalTime iso={j.lastOkAt} /> : '—'}</td>
              <td className="py-1.5 text-right">
                <form action={runSyncAction.bind(null, j.job as never)}>
                  <ActionButton disabled={!writable || !s.configured}>Sync now</ActionButton>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {lastError && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">Last error ({LABELS[lastError.job] ?? lastError.job}): {lastError.error}</p>}
      {!s.configured && <p className="mt-2 text-xs text-muted">Add the API-Football key under Keys &amp; integrations to start importing real matches and odds.</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-sm">
        <span>
          <span className="font-semibold">Countries &amp; leagues</span>{' '}
          <span className="text-xs text-muted">
            (every country and its leagues, once a day, 1 request) ·{' '}
            {s.leagues?.finishedAt ? (
              <>
                last import <LocalTime iso={s.leagues.finishedAt} />
                {s.leagues.ok === false ? <span className="text-red-600"> failed: {s.leagues.error}</span> : null}
                {s.leagues.ok && s.leagues.summary ? ` · ${s.leagues.summary.leagues ?? 0} leagues in ${s.leagues.summary.countries ?? 0} countries` : null}
              </>
            ) : (
              'not imported yet'
            )}
          </span>
        </span>
        <form action={runSyncAction.bind(null, 'leagues')}>
          <ActionButton disabled={!writable || !s.configured}>Import now</ActionButton>
        </form>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-sm">
        <span>
          <span className="font-semibold">Clean-up</span>{' '}
          <span className="text-xs text-muted">
            (every 15 min: stale, frozen and old matches, old logs) ·{' '}
            {s.cleanup?.finishedAt ? (
              <>
                last run <LocalTime iso={s.cleanup.finishedAt} />
                {s.cleanup.ok === false ? <span className="text-red-600"> failed: {s.cleanup.error}</span> : null}
                {s.cleanup.summary && s.cleanup.ok ? ` · ${CLEANUP_TEXT(s.cleanup.summary)}` : null}
              </>
            ) : (
              'not run yet'
            )}
          </span>
        </span>
        <form action={runSyncAction.bind(null, 'cleanup')}>
          <ActionButton disabled={!writable}>Run now</ActionButton>
        </form>
      </div>
    </Card>
  );
}

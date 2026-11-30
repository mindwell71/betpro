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
}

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
      {!s.configured && <p className="mt-2 text-xs text-muted">Add API_FOOTBALL_KEY to .env.production on the server to start importing real matches and odds.</p>}
    </Card>
  );
}

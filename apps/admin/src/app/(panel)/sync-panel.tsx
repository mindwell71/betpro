import { runSyncAction } from '../actions';
import { DiagnoseBox } from './diagnose-box';
import { ActionButton } from '@/components/action-button';
import { Card } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export interface SyncStatus {
  configured: boolean;
  dailyLimit: number;
  reserve?: number;
  usedToday: number;
  remainingToday?: number;
  maxPerMinute?: number;
  operatingHours?: string;
  operatingNow?: boolean;
  dayStartedAt: string;
  nextResetAt: string;
  jobs: { job: string; endpoint?: string; every?: string; share: number; usedToday: number; failedToday?: number; lastOkAt: string | null }[];
  errors?: { job: string; startedAt: string; requests: number; error: string | null }[];
  catalogue?: { upcomingMatches: number; withOdds: number; avgMarkets: number; maxMarkets: number };
  catalogueByDay?: { day: string; matches: number; withOdds: number }[];
  runs: { job: string; startedAt: string; ok: boolean | null; requests: number; error: string | null }[];
  cleanup: { finishedAt: string | null; ok: boolean | null; summary: Record<string, number> | null; error: string | null } | null;
  leagues?: { finishedAt: string | null; ok: boolean | null; summary: Record<string, number> | null; error: string | null } | null;
}

const CLEANUP_TEXT = (s: Record<string, number>) =>
  `${s.staleMatches ?? 0} stale, ${s.frozenMatches ?? 0} frozen, ${s.deletedMatches ?? 0} old matches removed`;

const LABELS: Record<string, string> = {
  live_scores: 'Live fixtures & scores',
  live_odds: 'Live odds',
  live_details: 'Live events & statistics',
  results: 'Results & settlement',
  fixtures: 'Upcoming fixtures (7 days)',
  odds_near: 'Pre-match odds, next 48 h',
  odds_far: 'Pre-match odds, days 2–7',
  standings: 'League standings',
  h2h: 'Head to head',
  teams: 'Team information',
  leagues: 'League information',
};

export function SyncPanel({ s, writable }: { s: SyncStatus; writable: boolean }) {
  const pct = Math.min(100, Math.round((s.usedToday / s.dailyLimit) * 100));
  const reservePct = s.reserve ? Math.round((s.reserve / s.dailyLimit) * 100) : 0;
  const remaining = s.remainingToday ?? s.dailyLimit - s.usedToday;
  const errors = s.errors ?? s.runs.filter((r) => r.ok === false).slice(0, 1);
  const failedToday = s.jobs.reduce((a, j) => a + (j.failedToday ?? 0), 0);
  return (
    <Card className="p-4 lg:col-span-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-bold">Sports data (API-Football)</h2>
        <span className={`text-sm font-semibold ${s.configured ? 'text-green-700' : 'text-amber-700'}`}>{s.configured ? 'Connected' : 'No API key set'}</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="API requests today">
        {[
          ['Daily allowance', s.dailyLimit.toLocaleString()],
          ['Used today', s.usedToday.toLocaleString()],
          ['Remaining', remaining.toLocaleString()],
          ['Kept in reserve', s.reserve ? `${s.reserve.toLocaleString()} (${reservePct}%)` : 'None: all used'],
          ['Failed runs today', failedToday.toLocaleString()],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg bg-surface px-3 py-2">
            <dt className="text-xs text-muted">{k}</dt>
            <dd className={`font-bold tabular-nums ${k === 'Failed runs today' && failedToday > 0 ? 'text-red-600' : ''}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3">
        <div className="flex flex-wrap justify-between gap-1 text-xs text-muted">
          <span>
            Fetching {s.operatingHours ?? '02:00–midnight'} Zimbabwe time{s.operatingNow === false ? ' · paused now (outside fetching hours)' : ''}
            {s.maxPerMinute ? ` · at most ${s.maxPerMinute} requests a minute` : ''}
          </span>
          <span>
            Resets <LocalTime iso={s.nextResetAt} /> (02:00 CAT)
          </span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Daily requests used">
          <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
        </div>
      </div>
      {s.catalogue && (
        <p className="mt-2 rounded-lg bg-surface px-3 py-2 text-xs" aria-label="Catalogue">
          Upcoming matches (next 7 days): <span className="font-bold tabular-nums">{s.catalogue.upcomingMatches.toLocaleString()}</span> · with odds:{' '}
          <span className="font-bold tabular-nums">{s.catalogue.withOdds.toLocaleString()}</span> · average markets per match:{' '}
          <span className="font-bold tabular-nums">{s.catalogue.avgMarkets}</span> (most: {s.catalogue.maxMarkets})
        </p>
      )}
      {writable && <DiagnoseBox />}
      {s.catalogueByDay && s.catalogueByDay.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[480px] text-xs" aria-label="Odds by day">
            <thead className="text-left uppercase tracking-wide text-muted">
              <tr><th className="py-1">Day (Zimbabwe time)</th><th className="py-1">Matches</th><th className="py-1">With odds</th><th className="py-1">Share</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {s.catalogueByDay.map((d) => {
                const pct = d.matches ? Math.round((d.withOdds / d.matches) * 100) : 0;
                return (
                  <tr key={d.day}>
                    <td className="py-1 font-semibold">{new Date(`${d.day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}</td>
                    <td className="py-1 tabular-nums">{d.matches.toLocaleString()}</td>
                    <td className="py-1 tabular-nums">{d.withOdds.toLocaleString()}</td>
                    <td className="py-1">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-1.5 w-20 overflow-hidden rounded-full bg-surface"><span className="block h-full bg-go-600" style={{ width: `${pct}%` }} /></span>
                        <span className="tabular-nums">{pct}%</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm" aria-label="Requests per endpoint">
        <thead className="text-left text-xs uppercase tracking-wide text-muted">
          <tr><th className="py-1.5">Data</th><th className="py-1.5">Fetched</th><th className="py-1.5">Used today</th><th className="py-1.5">Failed</th><th className="py-1.5">Last success</th><th /></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {s.jobs.map((j) => (
            <tr key={j.job}>
              <td className="py-1.5">
                <span className="font-medium">{LABELS[j.job] ?? j.job}</span>
                {j.endpoint && <span className="block font-mono text-[11px] text-muted">{j.endpoint}</span>}
              </td>
              <td className="py-1.5 text-xs">{j.every ?? '—'}</td>
              <td className="py-1.5 tabular-nums">
                {j.usedToday.toLocaleString()} <span className="text-xs text-muted">/ {j.share.toLocaleString()}</span>
              </td>
              <td className={`py-1.5 tabular-nums ${j.failedToday ? 'font-semibold text-red-600' : 'text-muted'}`}>{(j.failedToday ?? 0).toLocaleString()}</td>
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
      </div>
      {errors.length > 0 && (
        <div className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
          <p className="font-semibold">API errors today</p>
          <ul className="mt-1 space-y-0.5">
            {errors.map((e, i) => (
              <li key={i}>
                <LocalTime iso={e.startedAt} /> · {LABELS[e.job] ?? e.job}: {e.error}
              </li>
            ))}
          </ul>
        </div>
      )}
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

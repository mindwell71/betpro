'use client';

import { useActionState } from 'react';
import { diagnoseAction, type DiagnoseState } from '../actions';

const DOT = { ok: 'bg-green-600', warn: 'bg-amber-500', bad: 'bg-red-600' } as const;

/** Runs a few real requests with the stored key and lists, in plain words, what API-Football has against what the site has. */
export function DiagnoseBox() {
  const [state, run, pending] = useActionState<DiagnoseState>(diagnoseAction, {});
  return (
    <section className="mt-4 rounded-xl border border-line p-3" aria-label="Diagnose API-Football">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold">Diagnose API-Football</h3>
          <p className="text-xs text-muted">About 5 real requests with your key: account, today&rsquo;s matches, leagues, odds. Changes nothing.</p>
        </div>
        <form action={run}>
          <button disabled={pending} className="rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60">
            {pending ? 'Checking…' : 'Run check'}
          </button>
        </form>
      </div>
      {state.error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{state.error}</p>}
      {state.report && (
        <div className="mt-3 space-y-3" role="status">
          <ul className="space-y-1.5 text-sm">
            {state.report.findings.map((f, i) => (
              <li key={i} className="flex gap-2">
                <span className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[f.level]}`} aria-hidden />
                <span>{f.text}</span>
              </li>
            ))}
          </ul>
          {state.report.samples.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-xs" aria-label="Odds samples">
                <thead className="text-left uppercase tracking-wide text-muted">
                  <tr>
                    <th className="py-1">Match today</th>
                    <th className="py-1">Bookmakers</th>
                    <th className="py-1">Bet types sent</th>
                    <th className="py-1">Options sent</th>
                    <th className="py-1">Markets made</th>
                    <th className="py-1">Markets on the site</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {state.report.samples.map((x) => (
                    <tr key={x.match}>
                      <td className="py-1">{x.match}</td>
                      <td className="py-1 tabular-nums">{x.bookmakers}</td>
                      <td className="py-1 tabular-nums">{x.bets}</td>
                      <td className="py-1 tabular-nums">{x.options}</td>
                      <td className="py-1 tabular-nums">{x.marketsWeMake}</td>
                      <td className="py-1 tabular-nums">{x.marketsStored}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted">
            Checked {new Date(state.report.checkedAt).toLocaleString('en-GB')} · {state.report.requests} request{state.report.requests === 1 ? '' : 's'} used
          </p>
        </div>
      )}
    </section>
  );
}

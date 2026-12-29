'use client';

import { useActionState, useMemo, useState } from 'react';
import { COUNTRY_CODES } from '@betpro/shared';
import { refreshGeoDatabaseAction, saveGeoLockAction, type SimpleState } from '../../actions';
import type { GeoLock } from './page';

const names = (() => {
  try {
    const d = new Intl.DisplayNames(['en'], { type: 'region' });
    return (c: string) => d.of(c) ?? c;
  } catch {
    return (c: string) => c;
  }
})();

export function GeoLockForm({ initial }: { initial: GeoLock }) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [allowUnknown, setAllowUnknown] = useState(initial.allowUnknown);
  const [picked, setPicked] = useState<string[]>(initial.countries);
  const [q, setQ] = useState('');
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveGeoLockAction, {});
  const [dbState, dbAction, dbPending] = useActionState<SimpleState, FormData>(refreshGeoDatabaseAction, {});
  const all = useMemo(() => COUNTRY_CODES.map((c) => ({ code: c, name: names(c) })).sort((a, b) => a.name.localeCompare(b.name)), []);
  const shown = all.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || c.code === q.toUpperCase());
  const toggle = (c: string) => setPicked((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c].sort()));
  const you = initial.yourCountry;
  const lockingYourself = enabled && you && !picked.includes(you);

  return (
    <div className="space-y-4">
      <form action={action} className="space-y-4">
        <input type="hidden" name="countries" value={picked.join(',')} />
        <input type="hidden" name="enabled" value={enabled ? '1' : ''} />
        <input type="hidden" name="allowUnknown" value={allowUnknown ? '1' : ''} />

        <div className={`flex flex-wrap items-center gap-3 rounded-2xl p-4 ring-1 ${enabled ? 'bg-green-50 ring-green-300' : 'bg-white ring-line'}`}>
          <label className="flex items-center gap-3 text-base font-bold">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="size-6 accent-green-700" />
            Geo lock {enabled ? 'ON: only the countries below' : 'OFF: BetProStar works in every country'}
          </label>
          <span className="ml-auto text-sm text-muted" data-testid="geo-you">
            You are in: <b>{you ? `${names(you)} (${you})` : 'unknown'}</b>
          </span>
        </div>

        <div className="rounded-2xl bg-white p-4 ring-1 ring-line">
          <p className="text-sm font-bold">Turned on ({picked.length})</p>
          <div className="mt-2 flex flex-wrap gap-2" data-testid="geo-picked">
            {picked.length === 0 && <span className="text-sm text-muted">No countries yet.</span>}
            {picked.map((c) => (
              <button key={c} type="button" onClick={() => toggle(c)} className="rounded-full bg-green-700 px-3 py-1 text-sm font-semibold text-white" title="Turn off">
                {names(c)} ✕
              </button>
            ))}
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={allowUnknown} onChange={(e) => setAllowUnknown(e.target.checked)} className="mt-0.5 size-4" />
            <span>
              Let in visitors whose country cannot be told <span className="text-muted">(rare: new or unusual internet addresses)</span>
            </span>
          </label>
        </div>

        {lockingYourself && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">You are in {names(you)}, which is not turned on: you will not be able to open the player website from here (the admin panel keeps working).</p>}

        <div className="flex flex-wrap items-center gap-3">
          <button disabled={pending} className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Save countries'}</button>
          {state.ok && <span role="status" className="text-sm font-semibold text-green-700">{state.ok}</span>}
          {state.error && <span role="alert" className="text-sm text-red-600">{state.error}</span>}
        </div>
      </form>

      <div className="rounded-2xl bg-white p-4 ring-1 ring-line">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a country…" aria-label="Search a country" className="w-full max-w-sm rounded-lg border border-line px-3 py-2 text-sm" />
        <div className="mt-3 grid max-h-[420px] grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((c) => (
            <label key={c.code} className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-surface">
              <input type="checkbox" checked={picked.includes(c.code)} onChange={() => toggle(c.code)} aria-label={c.name} />
              {c.name} <span className="text-xs text-muted">{c.code}</span>
            </label>
          ))}
        </div>
      </div>

      <form action={dbAction} className="flex flex-wrap items-center gap-3 text-xs text-muted">
        <span>
          Country database (DB-IP Lite, updated monthly): {initial.database.loaded ? `loaded${initial.database.updatedAt ? ` ${initial.database.updatedAt.slice(0, 10)}` : ''}` : 'not loaded yet'}.
        </span>
        <button disabled={dbPending} className="font-semibold text-brand-600 hover:underline disabled:opacity-50">{dbPending ? 'Updating…' : 'Update now'}</button>
        {dbState.ok && <span className="text-green-700">{dbState.ok}</span>}
        {dbState.error && <span className="text-red-600">{dbState.error}</span>}
      </form>
    </div>
  );
}

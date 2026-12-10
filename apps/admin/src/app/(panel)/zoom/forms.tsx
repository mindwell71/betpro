'use client';

import { useActionState } from 'react';
import { saveZoomSettingsAction, updateZoomTeamAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

export interface ZoomSettings { enabled: boolean; matchSeconds: number; halftimeSeconds?: number; breakSeconds: number; marginBp: number; closeSeconds: number; roundsAhead: number; maxLegs: number }

export function SettingsForm({ s, disabled, product = 'zoom' }: { s: ZoomSettings; disabled: boolean; product?: 'zoom' | 'virtual' }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveZoomSettingsAction.bind(null, product), {});
  const num = (name: keyof ZoomSettings, label: string, hint: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="text-sm font-semibold">
      {label}
      <input name={name} type="number" required defaultValue={(s[name] as number | undefined) ?? 0} className={inputCls} {...props} />
      <span className="mt-0.5 block text-xs font-normal text-muted">{hint}</span>
    </label>
  );
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <FormMessages state={state} />
      <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2 lg:col-span-4">
        <input type="checkbox" name="enabled" defaultChecked={s.enabled} /> {product === 'virtual' ? 'Virtual Soccer' : 'Zoom Football'} running (new rounds are scheduled automatically, 24/7)
      </label>
      {num('matchSeconds', 'Match length (seconds)', `Both halves together; each half is half of it (${Math.round(s.matchSeconds / 2)} s now).`, { min: 30, max: 1800, step: 1 })}
      {num('halftimeSeconds', 'Half-time pause (seconds)', '0 = the second half starts straight away.', { min: 0, max: 600, step: 1 })}
      {num('breakSeconds', 'Break between rounds (seconds)', 'Pause after full time before the next league kicks off.', { min: 10, max: 1800, step: 1 })}
      <label className="text-sm font-semibold">
        House margin (%)
        <input name="marginPercent" type="number" required min={0} max={30} step={0.1} defaultValue={s.marginBp / 100} className={inputCls} />
        <span className="mt-0.5 block text-xs font-normal text-muted">Built into every price (8% is typical).</span>
      </label>
      {num('closeSeconds', 'Betting closes (seconds before kick-off)', 'No bets in the last seconds before kick-off.', { min: 0, max: 300, step: 1 })}
      {num('roundsAhead', 'Rounds scheduled ahead', 'So players can bet on the next round of every league.', { min: 1, max: 20, step: 1 })}
      {num('maxLegs', 'Most matches per bet', 'Accumulator size limit.', { min: 1, max: 30, step: 1 })}
      <div className="flex items-end">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Save settings'}</button>
      </div>
      <p className="text-xs text-muted sm:col-span-2 lg:col-span-4">Stake limits, maximum win and the betting on/off switch are shared with the sportsbook (Betting settings). Changes apply to rounds scheduled from now on; rounds already scheduled keep their times and odds.</p>
    </form>
  );
}

export function TeamForm({ team, disabled }: { team: { id: number; name: string; short: string; rating: number }; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(updateZoomTeamAction.bind(null, team.id), {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-1.5" aria-label={`Edit ${team.name}`}>
      <input name="name" defaultValue={team.name} required minLength={2} maxLength={60} aria-label="Team name" className="w-44 rounded-md border border-line px-2 py-1 text-sm" />
      <input name="short" defaultValue={team.short} required minLength={2} maxLength={4} aria-label="Short name" className="w-14 rounded-md border border-line px-2 py-1 text-sm uppercase" />
      <input name="rating" type="number" defaultValue={team.rating} required min={30} max={99} aria-label="Rating" className="w-16 rounded-md border border-line px-2 py-1 text-sm" />
      <button disabled={disabled || pending} className="rounded-md border border-line px-2 py-1 text-xs font-semibold hover:bg-surface disabled:opacity-50">{pending ? '…' : 'Save'}</button>
      {state.ok && <span role="status" className="text-xs text-green-700">✓</span>}
      {state.error && <span role="alert" className="text-xs text-red-600">{state.error}</span>}
    </form>
  );
}

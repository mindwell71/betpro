'use client';

import { useActionState, useState } from 'react';
import { createCompetitionAction, type SimpleState } from '../../actions';
import { DateTimeField, FormMessages, inputCls } from '@/components/form-bits';

const METRICS = {
  signups: { label: 'New sign-ups', unit: 'sign-ups' },
  first_deposits: { label: 'Customers making a first deposit', unit: 'customers' },
  deposit_volume: { label: 'Customer deposits ($)', unit: '$' },
  stake_volume: { label: 'Customer stakes ($)', unit: '$' },
  depositing_signups: { label: 'Sign-ups who deposit at least a certain amount', unit: 'sign-ups' },
} as const;

export function CompetitionForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(createCompetitionAction, {});
  const [metric, setMetric] = useState<keyof typeof METRICS>('signups');
  const [levels, setLevels] = useState(3);
  const money = metric === 'deposit_volume' || metric === 'stake_volume';
  return (
    <form action={action} key={state.ok ?? 'comp'} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <FormMessages state={state} />
      <label className="text-sm font-semibold sm:col-span-2">Name (agents see it)<input name="name" required minLength={2} maxLength={80} className={inputCls} /></label>
      <label className="text-sm font-semibold sm:col-span-2">
        Agents are measured on
        <select name="metric" value={metric} onChange={(e) => setMetric(e.target.value as keyof typeof METRICS)} className={inputCls}>
          {Object.entries(METRICS).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
        </select>
      </label>
      {metric === 'depositing_signups' && (
        <label className="text-sm font-semibold sm:col-span-2">
          Each sign-up must deposit at least ($)
          <input name="minDepositUsd" type="number" min={0.01} step={0.01} required defaultValue={10} className={inputCls} />
          <span className="mt-0.5 block text-xs font-normal text-muted">A customer counts once they have signed up through the agent during the competition and deposited at least this much in total during it.</span>
        </label>
      )}
      <DateTimeField name="startsAt" label="Starts" required />
      <DateTimeField name="endsAt" label="Ends" required />
      <label className="text-sm font-semibold sm:col-span-2">Description (optional)<input name="description" maxLength={300} className={inputCls} /></label>
      <label className="text-sm font-semibold sm:col-span-2">
        🎯 Target to beat ({money ? '$' : METRICS[metric].unit}, optional)
        <input name="targetToBeat" type="number" min={money ? 0.01 : 1} step={money ? 0.01 : 1} className={inputCls} />
        <span className="mt-0.5 block text-xs font-normal text-muted">Shown at the top of the agents&apos; leaderboard as &ldquo;Target to beat&rdquo;. It is your target, not an agent.</span>
      </label>
      <label className="flex items-center gap-2 self-end text-sm font-semibold sm:col-span-2">
        <input type="checkbox" name="targetRequired" className="size-4" /> Pay prizes only to agents who reach the target
      </label>
      <fieldset className="col-span-full rounded-lg border border-line p-3">
        <legend className="px-1 text-sm font-semibold">Targets and bonuses (each level is paid once, when reached)</legend>
        <div className="grid gap-2">
          {Array.from({ length: levels }, (_, i) => (
            <div key={i} className="grid grid-cols-[auto_1fr_1fr] items-end gap-2">
              <span className="pb-2 text-sm font-bold">Level {i + 1}</span>
              <label className="text-xs font-semibold">Target ({money ? '$' : METRICS[metric].unit})<input name={`target${i + 1}`} type="number" min={money ? 0.01 : 1} step={money ? 0.01 : 1} required className={inputCls} /></label>
              <label className="text-xs font-semibold">Bonus $<input name={`reward${i + 1}`} type="number" min={0.01} step={0.01} required className={inputCls} /></label>
            </div>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          {levels < 5 && <button type="button" onClick={() => setLevels(levels + 1)} className="rounded-lg border border-line px-2.5 py-1 text-xs font-semibold">Add level</button>}
          {levels > 1 && <button type="button" onClick={() => setLevels(levels - 1)} className="rounded-lg border border-line px-2.5 py-1 text-xs font-semibold">Remove level</button>}
        </div>
      </fieldset>
      <div className="flex items-end lg:col-start-4">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Creating…' : 'Create competition'}</button>
      </div>
    </form>
  );
}

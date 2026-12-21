'use client';

import { useActionState, useState } from 'react';
import { formatUsd } from '@betpro/shared';
import { partnerWithdrawAction, type PartnerWithdrawState } from './actions';

export function PartnerWithdrawForm({ earningsCents, capitalCents, capitalReturnable, minCents, earningsLeft }: { earningsCents: number; capitalCents: number; capitalReturnable: boolean; minCents: number; earningsLeft: number }) {
  const [state, action, pending] = useActionState<PartnerWithdrawState, FormData>(partnerWithdrawAction, {});
  const [kind, setKind] = useState<'earnings' | 'capital'>('earnings');
  const max = kind === 'earnings' ? earningsCents : capitalCents;
  const input = 'mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-ink dark:bg-white/5';
  return (
    <form action={action} key={state.ok ?? 'form'} className="space-y-3">
      {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state.ok && <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{state.ok}</p>}
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-1 text-sm font-semibold">What do you want to withdraw?</legend>
        <label className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold ${kind === 'earnings' ? 'border-brand-600 bg-brand-600 text-white' : 'border-line'}`}>
          <input type="radio" name="kind" value="earnings" checked={kind === 'earnings'} onChange={() => setKind('earnings')} className="sr-only" /> Earnings ({formatUsd(earningsCents)})
        </label>
        {capitalReturnable && (
          <label className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold ${kind === 'capital' ? 'border-brand-600 bg-brand-600 text-white' : 'border-line'}`}>
            <input type="radio" name="kind" value="capital" checked={kind === 'capital'} onChange={() => setKind('capital')} className="sr-only" /> Invested money ({formatUsd(capitalCents)})
          </label>
        )}
      </fieldset>
      <label className="block text-sm font-semibold">
        Amount ($)
        <input name="amount" type="number" min={minCents / 100} max={Math.max(max, minCents) / 100} step={0.01} required className={input} />
      </label>
      <label className="block text-sm font-semibold">
        Note for the owner (optional)
        <input name="note" maxLength={300} placeholder="e.g. Pay to my EcoCash 077…" className={input} />
      </label>
      <button disabled={pending || max < minCents || (kind === 'earnings' && earningsLeft <= 0)} className="w-full rounded-lg bg-brand-600 px-4 py-2.5 font-bold text-white disabled:opacity-50">
        {pending ? 'Sending…' : 'Ask for withdrawal'}
      </button>
    </form>
  );
}

'use client';

import { useActionState, useState } from 'react';
import { giveBonusAction, giveFreeSpinsAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls, newRequestId } from '@/components/form-bits';

export function GiveBonusForm({ disabled, defaultExpiryDays }: { disabled: boolean; defaultExpiryDays: number }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(giveBonusAction, {});
  const [requestId] = useState(newRequestId);
  return (
    <form action={action} key={state.ok ?? 'give'} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
      <FormMessages state={state} />
      <input type="hidden" name="requestId" value={state.ok ? newRequestId() : requestId} />
      <label className="text-sm font-semibold lg:col-span-2">Player phone<input name="phone" required placeholder="+263 77 123 4567" className={inputCls} /></label>
      <label className="text-sm font-semibold">Amount $<input name="amountUsd" type="number" min={0.01} step={0.01} required className={inputCls} /></label>
      <label className="text-sm font-semibold">Expires after (days)<input name="expiryDays" type="number" min={1} max={365} step={1} defaultValue={defaultExpiryDays} className={inputCls} /></label>
      <label className="text-sm font-semibold">Wagering (× bonus)<input name="wagering" type="number" min={0} max={50} step={1} defaultValue={0} className={inputCls} /></label>
      <label className="text-sm font-semibold">Reason<input name="note" required minLength={3} maxLength={80} placeholder="e.g. loyalty gift" className={inputCls} /></label>
      <div className="flex items-end lg:col-start-6">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Giving…' : 'Give bonus'}</button>
      </div>
    </form>
  );
}

export function GiveFreeSpinsForm({ disabled, defaults }: { disabled: boolean; defaults: { spinValueUsd: number; expiryDays: number; maxSpins: number } }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(giveFreeSpinsAction, {});
  const [requestId] = useState(newRequestId);
  return (
    <form action={action} key={state.ok ?? 'spins'} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
      <FormMessages state={state} />
      <input type="hidden" name="requestId" value={state.ok ? newRequestId() : requestId} />
      <label className="text-sm font-semibold lg:col-span-2">Player phone<input name="phone" required placeholder="+263 77 123 4567" className={inputCls} /></label>
      <label className="text-sm font-semibold">Number of spins<input name="spins" type="number" min={1} max={defaults.maxSpins} step={1} required defaultValue={10} className={inputCls} /></label>
      <label className="text-sm font-semibold">Value per spin $<input name="spinValueUsd" type="number" min={0.01} step={0.01} defaultValue={defaults.spinValueUsd} className={inputCls} /></label>
      <label className="text-sm font-semibold">Expires after (days)<input name="expiryDays" type="number" min={1} max={90} step={1} defaultValue={defaults.expiryDays} className={inputCls} /></label>
      <label className="text-sm font-semibold">Reason<input name="note" required minLength={3} maxLength={80} placeholder="e.g. weekend promo" className={inputCls} /></label>
      <div className="flex items-end lg:col-start-6">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Giving…' : 'Give free spins'}</button>
      </div>
    </form>
  );
}

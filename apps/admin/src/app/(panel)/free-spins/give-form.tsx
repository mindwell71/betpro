'use client';

import { useActionState, useState } from 'react';
import { giveFreeSpinsAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls, newRequestId } from '@/components/form-bits';
import { AudiencePicker } from '../promotions/audience-picker';

/** Give Aviator free spins to every player, or a group chosen by conditions (never one picked player). */
export function GiveFreeSpinsForm({ disabled, valueUsd, maxSpins, days }: { disabled: boolean; valueUsd: number; maxSpins: number; days: number }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(giveFreeSpinsAction, {});
  // A new id after each give, so one click never gives twice but the next batch is new.
  const [requestId] = useState(newRequestId);
  return (
    <form action={action} key={state.ok ?? 'spins'} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <FormMessages state={state} />
      <input type="hidden" name="requestId" value={state.ok ? newRequestId() : requestId} />
      <label className="text-sm font-semibold">
        Value of each spin ($)
        <input name="valueUsd" type="number" min={0.01} step={0.01} required defaultValue={valueUsd} className={inputCls} />
      </label>
      <label className="text-sm font-semibold">
        Spins per player
        <input name="spins" type="number" min={1} max={maxSpins} step={1} required defaultValue={5} className={inputCls} />
        <span className="mt-0.5 block text-xs font-normal text-muted">Up to {maxSpins} (Settings).</span>
      </label>
      <label className="text-sm font-semibold">
        Days to claim and use
        <input name="days" type="number" min={1} max={365} step={1} required defaultValue={days} className={inputCls} />
      </label>
      <AudiencePicker label="Who" />
      <div className="flex items-end">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Giving…' : 'Give free spins'}</button>
      </div>
    </form>
  );
}

'use client';

import { useActionState, useState } from 'react';
import { grantFreeBetAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls, newRequestId } from '@/components/form-bits';

export function GrantFreeBetForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(grantFreeBetAction, {});
  const [requestId] = useState(newRequestId);
  return (
    <form action={action} key={state.ok ?? 'grant'} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
      <FormMessages state={state} />
      <input type="hidden" name="requestId" value={state.ok ? newRequestId() : requestId} />
      <label className="text-sm font-semibold lg:col-span-2">Player phone<input name="phone" required placeholder="+263 77 123 4567" className={inputCls} /></label>
      <label className="text-sm font-semibold">Amount $<input name="amountUsd" type="number" min={0.01} step={0.01} required className={inputCls} /></label>
      <label className="text-sm font-semibold">Minimum odds<input name="minOdds" type="number" min={1} step={0.01} defaultValue={1.5} className={inputCls} /></label>
      <label className="text-sm font-semibold">Expires after (days)<input name="expiryDays" type="number" min={1} max={365} step={1} defaultValue={7} className={inputCls} /></label>
      <label className="text-sm font-semibold">Reason<input name="note" required minLength={3} maxLength={150} placeholder="e.g. loyalty gift" className={inputCls} /></label>
      <div className="flex items-end lg:col-start-6">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Giving…' : 'Give free bet'}</button>
      </div>
    </form>
  );
}

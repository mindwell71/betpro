'use client';

import { useActionState, useState } from 'react';
import { recordMoneyAction, type SimpleState } from '../../../actions';

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function MoneyForm({ playerId }: { playerId: number }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(recordMoneyAction.bind(null, playerId), {});
  // A fresh id per successful submission: a double click on one submission posts once.
  const [requestId] = useState(newId);
  const input = 'mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm';
  return (
    <form action={action} className="space-y-2" key={state.ok ?? 'form'}>
      <input type="hidden" name="requestId" value={state.ok ? newId() : requestId} />
      {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state.ok && <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{state.ok}</p>}
      <label className="block text-sm font-semibold">
        Type
        <select name="type" className={input} defaultValue="deposit">
          <option value="deposit">Add funds: cash deposit</option>
          <option value="credit">Add funds: credit / correction</option>
          <option value="debit">Subtract funds: debit / correction</option>
        </select>
      </label>
      <label className="block text-sm font-semibold">Amount (USD)<input name="amountUsd" type="number" min={0.01} step={0.01} required className={input} /></label>
      <label className="block text-sm font-semibold">Note<input name="note" required minLength={3} maxLength={200} placeholder="e.g. Cash received at Harare office" className={input} /></label>
      <button disabled={pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Save'}</button>
      <p className="text-xs text-muted">Every entry is recorded in the audit log with your name.</p>
    </form>
  );
}

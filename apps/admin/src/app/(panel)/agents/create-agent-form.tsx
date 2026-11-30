'use client';

import { useActionState } from 'react';
import { createAgentAction, type AgentFormState } from '../../actions';

export function CreateAgentForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState<AgentFormState, FormData>(createAgentAction, {});
  const input = 'mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-brand-500';
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2 lg:col-span-5">{state.error}</p>}
      {state.ok && <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800 sm:col-span-2 lg:col-span-5">{state.ok}</p>}
      <label className="text-sm font-semibold">Player phone<input name="phone" required placeholder="+263 77 123 4567" className={input} /></label>
      <label className="text-sm font-semibold">Agent name<input name="displayName" required minLength={2} maxLength={80} className={input} /></label>
      <label className="text-sm font-semibold">Referral code <span className="font-normal text-muted">(optional)</span><input name="code" pattern="[A-Za-z0-9]{3,20}" placeholder="auto" className={input} /></label>
      <label className="text-sm font-semibold">Commission
        <span className="mt-1 flex gap-1">
          <input name="commissionRate" type="number" min={0} max={100} step={0.01} required placeholder="%" aria-label="Commission rate %" className="w-20 rounded-lg border border-line px-2 py-2 text-sm" />
          <select name="commissionBasis" aria-label="Commission basis" className="min-w-0 flex-1 rounded-lg border border-line px-2 py-2 text-sm">
            <option value="net_revenue">of net revenue</option>
            <option value="deposits">of deposits</option>
          </select>
        </span>
      </label>
      <div className="flex items-end">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Creating…' : 'Create agent'}</button>
      </div>
    </form>
  );
}

'use client';

import { useActionState } from 'react';
import { createAgentAction, type AgentFormState } from '../../actions';

export function CreateAgentForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState<AgentFormState, FormData>(createAgentAction, {});
  const input = 'mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-brand-500';
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2 lg:col-span-4">{state.error}</p>}
      {state.ok && <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800 sm:col-span-2 lg:col-span-4">{state.ok}</p>}
      <label className="text-sm font-semibold">Player phone<input name="phone" required placeholder="+263 77 123 4567" className={input} /></label>
      <label className="text-sm font-semibold">Agent name<input name="displayName" required minLength={2} maxLength={80} className={input} /></label>
      <p className="self-end pb-2 text-xs text-muted">Standard plan: 25% of first deposit (max $3) + 30% of each ticket stake (max $3).</p>
      <div className="flex items-end">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Creating…' : 'Create agent'}</button>
      </div>
    </form>
  );
}

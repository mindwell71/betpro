'use client';

import { useActionState } from 'react';
import { applyAgentAction, type AgentState } from '../actions';

export function ApplyForm({ defaultName }: { defaultName: string }) {
  const [state, action, pending] = useActionState<AgentState, FormData>(applyAgentAction, {});
  if (state.ok) return <p role="status" className="mt-2 rounded-xl bg-green-50 p-3 text-sm text-green-800">{state.ok}</p>;
  return (
    <form action={action} className="mt-2 space-y-3">
      {state.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{state.error}</p>}
      <label className="block text-sm font-semibold">
        Agent name (customers see it)
        <input name="displayName" required minLength={2} maxLength={80} defaultValue={defaultName} className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base" />
      </label>
      <label className="block text-sm font-semibold">
        Where will you find customers? (optional)
        <textarea name="message" maxLength={500} rows={3} placeholder="e.g. I have a shop in Mbare and a WhatsApp group of 300 people" className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base" />
      </label>
      <button disabled={pending} className="w-full rounded-xl bg-go-600 py-3 font-bold text-white disabled:opacity-60">{pending ? 'Sending…' : 'Become an agent now'}</button>
    </form>
  );
}

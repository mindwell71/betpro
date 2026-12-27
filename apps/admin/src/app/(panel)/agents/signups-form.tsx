'use client';

import { useActionState, useState } from 'react';
import { adjustAgentSignupsAction, type SimpleState } from '../../actions';

/** The agent's sign-up count, with a form to add or take off sign-ups by hand. */
export function AgentSignupsForm({ agentId, name, signups, disabled }: { agentId: number; name: string; signups: number; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<'add' | 'subtract'>('add');
  const [count, setCount] = useState('');
  const [reason, setReason] = useState('');
  const [state, action, pending] = useActionState<SimpleState, FormData>(adjustAgentSignupsAction.bind(null, agentId), {});
  return (
    <div className="text-xs">
      <span className="block text-sm font-semibold tabular-nums" data-testid="agent-signups">{signups}</span>
      {!disabled && !open && (
        <button type="button" onClick={() => setOpen(true)} className="mt-1 font-semibold text-brand-600 hover:underline">
          Edit sign-ups
        </button>
      )}
      {open && (
        <form action={action} aria-label={`Sign-ups of ${name}`} className="mt-2 grid w-52 gap-1.5 rounded-lg border border-line bg-surface p-2">
          <div className="flex gap-3">
            <label className="flex items-center gap-1"><input type="radio" name="direction" value="add" checked={direction === 'add'} onChange={() => setDirection('add')} /> Add</label>
            <label className="flex items-center gap-1"><input type="radio" name="direction" value="subtract" checked={direction === 'subtract'} onChange={() => setDirection('subtract')} /> Take off</label>
          </div>
          <label className="flex items-center gap-1">
            <span className="text-muted">How many</span>
            <input name="count" value={count} onChange={(e) => setCount(e.target.value)} type="number" min={1} step={1} required aria-label="Number of sign-ups" className="w-20 rounded border border-line bg-white px-1.5 py-1" />
          </label>
          <textarea name="reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} rows={2} placeholder="Reason (audit log only)" aria-label="Reason" className="rounded border border-line bg-white px-1.5 py-1" />
          <div className="flex gap-2">
            <button disabled={pending} className="rounded bg-brand-600 px-2.5 py-1 font-semibold text-white disabled:opacity-60">{pending ? 'Saving…' : 'Save'}</button>
            <button type="button" onClick={() => setOpen(false)} className="rounded border border-line px-2.5 py-1">Close</button>
          </div>
          {state.error && <p role="alert" className="text-red-600">{state.error}</p>}
          {state.ok && <p role="status" className="font-semibold text-green-700">{state.ok}</p>}
        </form>
      )}
    </div>
  );
}

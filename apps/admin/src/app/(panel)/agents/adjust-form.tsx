'use client';

import { useActionState, useState } from 'react';
import { adjustAgentAccountAction, type SimpleState } from '../../actions';
import { formatUsd } from '@/lib/money';

/** Add money to or take money off an agent's locked account. */
export function AgentAdjustForm({ agentId, name, lockedCents, disabled }: { agentId: number; name: string; lockedCents: number; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  // Kept in state, so a refused attempt keeps what was typed.
  const [direction, setDirection] = useState<'add' | 'subtract'>('add');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [state, action, pending] = useActionState<SimpleState, FormData>(adjustAgentAccountAction.bind(null, agentId), {});
  return (
    <div className="text-xs">
      <span className="block text-sm font-semibold tabular-nums" data-testid="agent-locked-admin">{formatUsd(lockedCents)}</span>
      <span className="block text-muted">locked, paid Wednesday 12:00</span>
      {!disabled && !open && (
        <button type="button" onClick={() => setOpen(true)} className="mt-1 font-semibold text-brand-600 hover:underline">
          Add or take off money
        </button>
      )}
      {open && (
        <form action={action} aria-label={`Agent account of ${name}`} className="mt-2 grid w-56 gap-1.5 rounded-lg border border-line bg-surface p-2">
          <div className="flex gap-3">
            <label className="flex items-center gap-1"><input type="radio" name="direction" value="add" checked={direction === 'add'} onChange={() => setDirection('add')} /> Add</label>
            <label className="flex items-center gap-1"><input type="radio" name="direction" value="subtract" checked={direction === 'subtract'} onChange={() => setDirection('subtract')} /> Take off</label>
          </div>
          <label className="flex items-center gap-1">
            <span className="text-muted">Amount $</span>
            <input name="amountUsd" value={amount} onChange={(e) => setAmount(e.target.value)} type="number" min={0.01} step={0.01} required aria-label="Amount in dollars" className="w-24 rounded border border-line bg-white px-1.5 py-1" />
          </label>
          <textarea name="reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} rows={2} placeholder="Reason (the agent sees it)" aria-label="Reason" className="rounded border border-line bg-white px-1.5 py-1" />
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

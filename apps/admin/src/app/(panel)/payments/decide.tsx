'use client';

import { useActionState, useState, useTransition } from 'react';
import { checkDepositAction, decideWithdrawalAction, type SimpleState } from '../../actions';

/** Approve (after sending the money on EcoCash) or reject (money returned to the player). */
export function DecideWithdrawal({ id, amount, number }: { id: number; amount: string; number: string }) {
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);
  const [approveState, approve, approving] = useActionState<SimpleState, FormData>(decideWithdrawalAction.bind(null, id, 'approve'), {});
  const [rejectState, reject, rejecting] = useActionState<SimpleState, FormData>(decideWithdrawalAction.bind(null, id, 'reject'), {});
  const state = mode === 'reject' ? rejectState : approveState;
  if (!mode)
    return (
      <div className="flex gap-1.5">
        <button onClick={() => setMode('approve')} className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-bold text-white">Approve</button>
        <button onClick={() => setMode('reject')} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-red-600 ring-1 ring-red-200">Reject</button>
      </div>
    );
  return (
    <form action={mode === 'approve' ? approve : reject} className="flex w-56 flex-col gap-1.5">
      {mode === 'approve' ? (
        <>
          <p className="text-xs text-muted">Send {amount} to EcoCash {number} first, then confirm.</p>
          <input name="note" maxLength={200} placeholder="EcoCash reference (optional)" aria-label={`EcoCash reference for withdrawal ${id}`} className="rounded border border-line px-2 py-1 text-xs" />
        </>
      ) : (
        <input name="note" required minLength={3} maxLength={200} placeholder="Reason (the player sees this)" aria-label={`Reason for rejecting withdrawal ${id}`} className="rounded border border-line px-2 py-1 text-xs" />
      )}
      <div className="flex gap-1.5">
        <button disabled={approving || rejecting} className={`rounded px-2 py-1 text-xs font-bold text-white disabled:opacity-50 ${mode === 'approve' ? 'bg-green-600' : 'bg-red-600'}`}>
          {mode === 'approve' ? 'I have sent it' : 'Reject & return money'}
        </button>
        <button type="button" onClick={() => setMode(null)} className="text-xs text-muted">Cancel</button>
      </div>
      {state.error && <span className="text-xs text-red-600">{state.error}</span>}
    </form>
  );
}

export function CheckDeposit({ id }: { id: number }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span>
      <button disabled={pending} onClick={() => start(async () => { const r = await checkDepositAction(id); setMsg(r.ok ?? r.error ?? 'Could not check'); })} className="text-xs font-semibold text-brand-600 hover:underline disabled:opacity-50">
        {pending ? 'Checking…' : 'Check with Dischub'}
      </button>
      {msg && <span className="block text-xs text-muted">{msg}</span>}
    </span>
  );
}

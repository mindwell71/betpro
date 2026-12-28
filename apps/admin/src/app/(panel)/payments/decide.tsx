'use client';

import { useActionState, useState, useTransition } from 'react';
import { approveDepositAction, checkDepositAction, decideWithdrawalAction, type SimpleState } from '../../actions';

/** Approve (after sending the money on EcoCash) or reject (money returned to the player). */
export function DecideWithdrawal({ id, amount, amountCents, number }: { id: number; amount: string; amountCents: number; number: string }) {
  // EcoCash has no cents: suggest the whole dollars; the rest goes back to the player.
  const whole = Math.max(1, Math.floor(amountCents / 100));
  const [sent, setSent] = useState(String(whole));
  const sentCents = Math.round(Number(sent) * 100);
  const back = Number.isFinite(sentCents) && sentCents > 0 && sentCents <= amountCents ? amountCents - sentCents : null;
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
          <p className="text-xs text-muted">Asked: {amount}. Send to EcoCash {number}, then type what you sent.</p>
          <label className="text-xs font-semibold">
            Amount sent ($)
            <input
              name="sentUsd"
              value={sent}
              onChange={(e) => setSent(e.target.value)}
              inputMode="decimal"
              required
              aria-label={`Amount sent for withdrawal ${id}`}
              className="mt-0.5 block w-full rounded border border-line px-2 py-1 text-sm font-bold"
            />
          </label>
          {back !== null && back > 0 && <p className="text-xs font-semibold text-green-700" data-testid="withdrawal-back">${(back / 100).toFixed(2)} goes back to the player&apos;s balance.</p>}
          {back === null && sent !== '' && <p className="text-xs font-semibold text-red-600">Must be more than $0 and at most {amount}.</p>}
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

/**
 * Money reached the business account but Dischub showed an error (or it timed out):
 * staff check their EcoCash/Dischub statement, then credit the deposit by hand.
 */
export function ApproveDeposit({ id, amount }: { id: number; amount: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<SimpleState, FormData>(approveDepositAction.bind(null, id), {});
  if (state.ok) return <span role="status" className="block text-xs font-semibold text-green-700">{state.ok}</span>;
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-1 block text-xs font-semibold text-green-700 hover:underline">
        Approve manually
      </button>
    );
  return (
    <form action={action} className="mt-1 w-56 space-y-1 rounded-lg bg-green-50 p-2 text-xs">
      <p className="font-semibold text-green-900">Only if the {amount} is really in your EcoCash/Dischub account.</p>
      <input name="note" required minLength={3} maxLength={200} placeholder="EcoCash or Dischub reference" aria-label="Payment reference" className="w-full rounded border border-line bg-white px-2 py-1" />
      <div className="flex gap-2">
        <button disabled={pending} className="rounded bg-green-700 px-2 py-1 font-bold text-white disabled:opacity-50">{pending ? 'Approving…' : `Approve ${amount}`}</button>
        <button type="button" onClick={() => setOpen(false)} className="font-semibold text-muted">Cancel</button>
      </div>
      {state.error && <p role="alert" className="text-red-600">{state.error}</p>}
    </form>
  );
}

'use client';

import { useActionState, useState } from 'react';
import { approveAgentRequestAction, rejectAgentRequestAction, type SimpleState } from '../../actions';

export interface AgentRequest { id: number; userId: number; displayName: string; message: string | null; status: 'pending' | 'approved' | 'rejected'; rejectReason: string | null; createdAt: string; phone: string; fullName: string | null }

/** One waiting request: approve (they become an agent) or reject with a reason the player sees. */
export function RequestRow({ r, disabled }: { r: AgentRequest; disabled: boolean }) {
  const [rejecting, setRejecting] = useState(false);
  const [approveState, approve, approving] = useActionState<SimpleState>(approveAgentRequestAction.bind(null, r.id), {});
  const [rejectState, reject, rejectPending] = useActionState<SimpleState, FormData>(rejectAgentRequestAction.bind(null, r.id), {});
  const error = approveState.error ?? rejectState.error;
  return (
    <li className="flex flex-wrap items-start gap-3 px-4 py-3" aria-label={`Request from ${r.displayName}`}>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{r.displayName} <span className="text-xs font-normal text-muted">· {r.fullName ?? 'Player'} · {r.phone}</span></p>
        {r.message && <p className="mt-0.5 text-sm text-muted">“{r.message}”</p>}
        <p className="text-xs text-muted">Asked {new Date(r.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
        {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
      </div>
      {rejecting ? (
        <form action={reject} className="flex flex-wrap items-center gap-2">
          <input name="reason" required minLength={2} maxLength={300} placeholder="Reason the player sees" aria-label="Reason" className="w-64 rounded-lg border border-line px-3 py-1.5 text-sm" />
          <button disabled={disabled || rejectPending} className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">{rejectPending ? 'Rejecting…' : 'Confirm reject'}</button>
          <button type="button" onClick={() => setRejecting(false)} className="text-sm text-muted underline">Cancel</button>
        </form>
      ) : (
        <div className="flex gap-2">
          <form action={approve}>
            <button disabled={disabled || approving} className="rounded-lg bg-green-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">{approving ? 'Approving…' : 'Approve'}</button>
          </form>
          <button type="button" disabled={disabled} onClick={() => setRejecting(true)} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-surface disabled:opacity-50">
            Reject
          </button>
        </div>
      )}
    </li>
  );
}

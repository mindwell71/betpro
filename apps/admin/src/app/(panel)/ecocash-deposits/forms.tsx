'use client';

import { useActionState, useState } from 'react';
import { decideManualDepositAction, type SimpleState } from '../../actions';
import { FormMessages } from '@/components/form-bits';

export function Decide({ id, reverseCents }: { id: number; reverseCents: string }) {
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);
  const [approveState, approve, approving] = useActionState<SimpleState, FormData>(decideManualDepositAction.bind(null, id, 'approve'), {});
  const [rejectState, reject, rejecting] = useActionState<SimpleState, FormData>(decideManualDepositAction.bind(null, id, 'reject'), {});
  const state = mode === 'reject' ? rejectState : approveState;
  if (!mode)
    return (
      <div className="flex gap-2">
        <button onClick={() => setMode('approve')} className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-bold text-white">Approve</button>
        <button onClick={() => setMode('reject')} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-red-600 ring-1 ring-red-200">Reject</button>
      </div>
    );
  return (
    <form action={mode === 'approve' ? approve : reject} className="flex w-64 flex-col gap-1.5">
      <FormMessages state={state} />
      {mode === 'approve' ? (
        <input name="note" maxLength={300} placeholder="Note (optional)" aria-label={`Note for deposit ${id}`} className="rounded border border-line px-2 py-1 text-xs" />
      ) : (
        <>
          <input name="note" required minLength={3} maxLength={300} placeholder="Reason (the player sees this)" aria-label={`Reason for rejecting deposit ${id}`} className="rounded border border-line px-2 py-1 text-xs" />
          <p className="text-xs text-red-700">Takes back {reverseCents} from the player.</p>
        </>
      )}
      <div className="flex gap-1.5">
        <button disabled={approving || rejecting} className={`flex-1 rounded px-2 py-1 text-xs font-bold text-white disabled:opacity-50 ${mode === 'approve' ? 'bg-green-600' : 'bg-red-600'}`}>
          {mode === 'approve' ? 'Found on statement: approve' : 'Reject & take back'}
        </button>
        <button type="button" onClick={() => setMode(null)} className="rounded px-2 py-1 text-xs text-muted ring-1 ring-line">Back</button>
      </div>
    </form>
  );
}

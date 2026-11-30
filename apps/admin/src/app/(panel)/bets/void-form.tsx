'use client';

import { useActionState, useState } from 'react';
import { voidTicketAction, type SimpleState } from '../../actions';

export function VoidTicketForm({ ticketId }: { ticketId: number }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<SimpleState, FormData>(voidTicketAction.bind(null, ticketId), {});
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="mt-1 block text-xs font-semibold text-red-600 hover:underline">
        Void…
      </button>
    );
  }
  return (
    <form action={action} className="mt-1 flex flex-col gap-1">
      <input name="reason" required minLength={3} maxLength={200} placeholder="Reason" aria-label={`Reason for voiding ticket ${ticketId}`} className="w-40 rounded border border-line px-2 py-1 text-xs" />
      <button disabled={pending} className="rounded bg-red-600 px-2 py-1 text-xs font-bold text-white disabled:opacity-50">{pending ? '…' : 'Void & refund'}</button>
      {state.error && <span className="text-xs text-red-600">{state.error}</span>}
    </form>
  );
}

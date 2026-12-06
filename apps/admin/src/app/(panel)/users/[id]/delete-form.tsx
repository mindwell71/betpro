'use client';

import { useActionState, useState } from 'react';
import { deletePlayerAction, type SimpleState } from '../../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

/** Owner only: delete the player (type DELETE and give a reason). */
export function DeletePlayerForm({ playerId }: { playerId: number }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(deletePlayerAction.bind(null, playerId), {});
  // Kept if the first try shows an error (the form itself is cleared after each try).
  const [reason, setReason] = useState('');
  return (
    <form id="delete" action={action} aria-label="Delete player" className="space-y-2 rounded-lg border border-red-200 bg-red-50/60 p-3">
      <h3 className="font-bold text-red-800">Delete player</h3>
      <p className="text-xs text-red-900/80">
        Signs the player out for good and removes their name and phone number. Their betting and payment records are kept (accounts and the law need them);
        a player with no history at all is removed completely. The balance must be $0, with no open tickets or waiting withdrawals.
      </p>
      <FormMessages state={state} />
      <label className="block text-xs font-semibold">
        Reason
        <input name="reason" required minLength={5} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Player asked to close the account" className={inputCls} />
      </label>
      <label className="block text-xs font-semibold">
        Type DELETE to confirm
        <input name="confirm" required autoComplete="off" className={`${inputCls} font-mono`} />
      </label>
      <button disabled={pending} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
        {pending ? 'Deleting…' : 'Delete player'}
      </button>
    </form>
  );
}

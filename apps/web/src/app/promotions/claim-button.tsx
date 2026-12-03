'use client';

import { useActionState } from 'react';
import { claimOfferAction, type ClaimState } from './actions';

export function ClaimButton({ offerId, canClaim, label }: { offerId: number; canClaim: boolean; label: string }) {
  const [state, action, pending] = useActionState<ClaimState, FormData>(claimOfferAction.bind(null, offerId), {});
  return (
    <form action={action} className="mt-3 space-y-2">
      {state.error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state.ok && <p role="status" className="rounded-xl bg-green-50 px-3 py-2 text-sm font-semibold text-green-800">{state.ok}</p>}
      {!state.ok && (
        <button disabled={!canClaim || pending} className="w-full rounded-xl bg-go-600 py-2.5 font-bold text-white disabled:bg-line disabled:text-muted">
          {pending ? 'Claiming…' : label}
        </button>
      )}
    </form>
  );
}

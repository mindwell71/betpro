'use client';

import { useActionState } from 'react';
import { TicketPercent } from 'lucide-react';
import { redeemCodeAction, type ClaimState } from './actions';

/** "Have a promo code?": players type a code staff shared with them. */
export function PromoCodeForm() {
  const [state, action, pending] = useActionState<ClaimState, FormData>(redeemCodeAction, {});
  return (
    <section aria-labelledby="code-title" className="rounded-2xl bg-white p-4 ring-1 ring-line">
      <h2 id="code-title" className="flex items-center gap-2 font-bold">
        <TicketPercent className="size-5 text-brand-600" aria-hidden /> Have a promo code?
      </h2>
      <form action={action} className="mt-2 flex gap-2">
        <input
          name="code"
          required
          maxLength={20}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          placeholder="Enter code"
          aria-label="Promo code"
          className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2.5 font-mono text-sm uppercase tracking-wider outline-none focus:border-brand-500"
        />
        <button disabled={pending} className="shrink-0 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60">
          {pending ? 'Checking…' : 'Use code'}
        </button>
      </form>
      {state.error && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state.ok && <p role="status" className="mt-2 rounded-xl bg-green-50 px-3 py-2 text-sm font-semibold text-green-800">{state.ok}</p>}
    </section>
  );
}

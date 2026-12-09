'use client';

import { useActionState } from 'react';
import { Lock, Wallet } from 'lucide-react';
import { withdrawCommissionAction, type AgentState } from './actions';

export interface AgentAccount { availableCents: number; lockedCents: number; withdrawnCents: number; nextReleaseAt: string; lastReleaseAt: string }

const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The agent account: commission locked until Wednesday 12:00, and what can be moved to the wallet now. */
export function AgentAccountCard({ account, timeZone }: { account: AgentAccount; timeZone: string }) {
  const [state, action, pending] = useActionState<AgentState>(withdrawCommissionAction, {});
  const when = new Date(account.nextReleaseAt).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone });
  return (
    <section aria-labelledby="agent-account" className="rounded-2xl bg-white p-4 ring-1 ring-line">
      <h2 id="agent-account" className="font-bold">Agent account</h2>
      <p className="text-xs text-muted">Commission is released every Wednesday at 12:00. Until then it stays locked here.</p>
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-amber-50 p-3 text-amber-900">
          <p className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide"><Lock className="size-3.5" aria-hidden /> Locked</p>
          <p className="mt-1 text-xl font-bold tabular-nums" data-testid="agent-locked">{usd(account.lockedCents)}</p>
          <p className="text-xs">Released {when}</p>
        </div>
        <div className="rounded-xl bg-green-50 p-3 text-green-800">
          <p className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide"><Wallet className="size-3.5" aria-hidden /> Ready to withdraw</p>
          <p className="mt-1 text-xl font-bold tabular-nums" data-testid="agent-available">{usd(account.availableCents)}</p>
          <p className="text-xs">Withdrawn so far: {usd(account.withdrawnCents)}</p>
        </div>
      </div>
      {state.error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{state.error}</p>}
      {state.ok && <p role="status" className="mt-3 rounded-xl bg-green-50 p-3 text-sm text-green-800">{state.ok}</p>}
      <form action={action} className="mt-3">
        <button disabled={pending || account.availableCents <= 0} className="w-full rounded-xl bg-go-600 py-3 font-bold text-white disabled:opacity-50">
          {pending ? 'Moving…' : account.availableCents > 0 ? `Withdraw ${usd(account.availableCents)} to my wallet` : `Locked 🔒 until ${when}`}
        </button>
      </form>
    </section>
  );
}

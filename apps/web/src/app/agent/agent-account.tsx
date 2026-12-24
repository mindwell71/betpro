import Link from 'next/link';
import { Lock, Wallet } from 'lucide-react';

export interface AgentAccount { lockedCents: number; releasedCents: number; toDeductCents: number; nextReleaseAt: string; payouts: { id: number; amountCents: number; createdAt: string }[]; adjustments?: { id: number; amountCents: number; reason: string; createdAt: string }[] }

const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The locked agent account: commission goes in automatically after each first deposit and ticket,
 * and is released into the wallet automatically every Wednesday at 12:00.
 */
export function AgentAccountCard({ account, timeZone }: { account: AgentAccount; timeZone: string }) {
  const when = new Date(account.nextReleaseAt).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone });
  return (
    <section aria-labelledby="agent-account" className="rounded-2xl bg-white p-4 ring-1 ring-line">
      <h2 id="agent-account" className="font-bold">Agent account</h2>
      <p className="text-xs text-muted">Your commission goes in here automatically and stays locked. Every Wednesday at 12:00 it is released into your wallet automatically.</p>
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-amber-50 p-3 text-amber-900">
          <p className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide"><Lock className="size-3.5" aria-hidden /> Locked 🔒</p>
          <p className="mt-1 text-xl font-bold tabular-nums" data-testid="agent-locked">{usd(account.lockedCents)}</p>
          <p className="text-xs">Released {when}</p>
        </div>
        <div className="rounded-xl bg-green-50 p-3 text-green-800">
          <p className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide"><Wallet className="size-3.5" aria-hidden /> Released to wallet</p>
          <p className="mt-1 text-xl font-bold tabular-nums" data-testid="agent-released">{usd(account.releasedCents)}</p>
          <Link href="/wallet" className="text-xs font-semibold underline">Open wallet</Link>
        </div>
      </div>
      {account.toDeductCents > 0 && <p className="mt-2 text-xs text-muted">{usd(account.toDeductCents)} will be taken off the next release.</p>}
      {(account.adjustments?.length ?? 0) > 0 && (
        <ul className="mt-3 divide-y divide-line text-sm" aria-label="Changes by BetProStar">
          {account.adjustments!.slice(0, 5).map((a) => (
            <li key={a.id} className="flex items-start justify-between gap-3 py-1.5">
              <span>
                <span className="block">{a.reason}</span>
                <span className="block text-xs text-muted">{new Date(a.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone })} · locked until Wednesday 12:00</span>
              </span>
              <span className={`shrink-0 font-semibold tabular-nums ${a.amountCents > 0 ? 'text-green-700' : 'text-red-600'}`}>{a.amountCents > 0 ? '+' : '−'}{usd(Math.abs(a.amountCents))}</span>
            </li>
          ))}
        </ul>
      )}
      {account.payouts.length > 0 && (
        <ul className="mt-3 divide-y divide-line text-sm" aria-label="Releases">
          {account.payouts.slice(0, 5).map((p) => (
            <li key={p.id} className="flex justify-between py-1.5">
              <span className="text-muted">{new Date(p.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone })}</span>
              <span className="font-semibold tabular-nums text-green-700">+{usd(p.amountCents)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

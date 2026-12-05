'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { HandCoins, Lock } from 'lucide-react';
import { formatUsd } from '@betpro/shared/commission';
import { cashoutAction } from '@/app/bets/actions';

type Offer = { available: true; amountCents: number } | { available: false; reason: string };

/** "Cash out $X" on an open ticket: tap, confirm, done. Paused offers show why. */
export function CashoutButton({ ticketId, offer }: { ticketId: number; offer: Offer }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  if (!offer.available) {
    return (
      <p className="flex items-center gap-1.5 border-t border-line px-4 py-2 text-xs text-muted">
        <Lock className="size-3.5" aria-hidden /> {offer.reason}
      </p>
    );
  }
  const amount = formatUsd(offer.amountCents);
  const go = () =>
    start(async () => {
      const r = await cashoutAction(ticketId, offer.amountCents);
      setConfirming(false);
      if (r.ok) setMessage({ ok: true, text: `Cashed out ${formatUsd(r.amountCents)}. It's in your balance.` });
      else setMessage({ ok: false, text: r.message });
      router.refresh();
    });
  return (
    <div className="border-t border-line px-4 py-2.5">
      {message && <p role={message.ok ? 'status' : 'alert'} className={`mb-2 rounded-lg px-3 py-2 text-sm ${message.ok ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-800'}`}>{message.text}</p>}
      {confirming ? (
        <div className="flex items-center gap-2">
          <p className="flex-1 text-sm">Cash out for <b>{amount}</b> now? This can't be undone.</p>
          <button onClick={() => setConfirming(false)} disabled={pending} className="rounded-lg px-3 py-2 text-sm font-semibold ring-1 ring-line">Keep bet</button>
          <button onClick={go} disabled={pending} className="rounded-lg bg-amber-500 px-3 py-2 text-sm font-bold text-[#0b1437] disabled:opacity-60">{pending ? 'Checking…' : 'Confirm'}</button>
        </div>
      ) : (
        <button onClick={() => setConfirming(true)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 py-2.5 font-bold text-[#0b1437] hover:bg-amber-500">
          <HandCoins className="size-5" aria-hidden /> Cash out {amount}
        </button>
      )}
    </div>
  );
}

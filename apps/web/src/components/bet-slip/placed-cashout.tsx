'use client';

import { useEffect, useState } from 'react';
import { cashoutOfferAction, type CashoutOffer } from '@/app/bets/actions';
import { CashoutButton } from '../cashout-button';

/**
 * Cash out straight from the "Bet placed!" receipt: the ticket's current offer, refreshed every
 * 15 s while the receipt is open (prices move). Nothing shows until the first offer arrives.
 */
export function PlacedCashout({ ticketId }: { ticketId: number }) {
  const [offer, setOffer] = useState<CashoutOffer | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      void cashoutOfferAction(ticketId).then((o) => {
        if (alive && o) setOffer(o);
      });
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ticketId]);
  if (!offer) return null;
  return (
    <div role="group" className="mt-2 w-full overflow-hidden rounded-xl text-left ring-1 ring-line" aria-label="Cash out this ticket">
      <CashoutButton ticketId={ticketId} offer={offer} />
    </div>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { Bookmark, Copy, Share2 } from 'lucide-react';
import { bookSlipAction, loadBookingAction } from '@/app/bets/actions';
import { useBetSlip, type SlipCombo, type SlipSelection } from './context';

const shareUrl = (code: string) => `${window.location.origin}/?book=${code}`;

/** Book bet: saves the slip's picks under a code to share (or place later / at a till). */
export function BookBet() {
  const { selections, combos } = useBetSlip();
  const [code, setCode] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const key = JSON.stringify([selections.map((s) => [s.selectionId, s.odds]), combos.map((c) => [c.eventId, c.odds])]);
  const [bookedKey, setBookedKey] = useState('');
  const shown = code && bookedKey === key ? code : null;

  const book = () =>
    start(async () => {
      setMsg(null);
      const r = await bookSlipAction({ selections, combos });
      if (r.ok) {
        setCode(r.code);
        setBookedKey(key);
      } else setMsg(r.message);
    });
  const copy = async (c: string) => {
    try {
      await navigator.clipboard.writeText(c);
      setMsg('Copied');
    } catch {
      setMsg(c);
    }
  };
  const share = async (c: string) => {
    const text = `My BetProStar bet slip: booking code ${c}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'BetProStar booking code', text, url: shareUrl(c) });
        return;
      } catch {
        /* cancelled */
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${shareUrl(c)}`)}`, '_blank', 'noopener');
  };

  if (shown)
    return (
      <div className="rounded-xl border border-brand-600/30 bg-brand-50 px-3 py-2 text-sm" role="status" data-testid="booking-code">
        <p className="text-xs text-muted">Booking code (anyone can load these picks)</p>
        <div className="mt-0.5 flex items-center gap-2">
          <b className="text-xl tracking-[0.2em] text-brand-600">{shown}</b>
          <button type="button" onClick={() => copy(shown)} className="ml-auto inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-xs font-semibold ring-1 ring-line" aria-label="Copy booking code">
            <Copy className="size-3.5" aria-hidden /> Copy
          </button>
          <button type="button" onClick={() => share(shown)} className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-xs font-semibold ring-1 ring-line">
            <Share2 className="size-3.5" aria-hidden /> Share
          </button>
        </div>
        {msg && <p className="mt-1 text-xs text-green-700">{msg}</p>}
      </div>
    );
  return (
    <div>
      <button type="button" onClick={book} disabled={pending} className="flex w-full items-center justify-center gap-2 rounded-lg border border-brand-600 bg-white py-2.5 text-sm font-bold text-brand-600 hover:bg-brand-50 disabled:opacity-60">
        <Bookmark className="size-4" aria-hidden /> {pending ? 'Booking…' : 'Book bet'}
      </button>
      {msg && <p role="alert" className="mt-1 text-xs text-red-600">{msg}</p>}
    </div>
  );
}

/** Loads a booking code into the slip (empty slip). */
export function LoadBooking() {
  const { loadSlip } = useBetSlip();
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const load = () =>
    start(async () => {
      setMsg(null);
      const r = await loadBookingAction(code);
      if (!r.ok) return setMsg(r.message);
      if (r.selections.length + r.combos.length === 0) return setMsg('These matches have started or closed: nothing left to bet on.');
      loadSlip(r.selections as SlipSelection[], r.combos as SlipCombo[]);
      if (r.removed > 0) setMsg(`${r.removed} pick${r.removed === 1 ? '' : 's'} left out: no longer available.`);
    });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        load();
      }}
      className="mt-4 w-full max-w-xs"
      aria-label="Load a booking code"
    >
      <p className="mb-1 text-sm font-semibold">Have a booking code?</p>
      <div className="flex gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. K7P2QX" maxLength={12} aria-label="Booking code" className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 text-sm uppercase tracking-widest" />
        <button disabled={pending || code.trim().length < 4} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
          {pending ? 'Loading…' : 'Load'}
        </button>
      </div>
      {msg && <p role="alert" className="mt-1 text-xs text-red-600">{msg}</p>}
    </form>
  );
}

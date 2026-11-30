'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Trash2, X, ReceiptText, ChevronUp } from 'lucide-react';
import { accumulatorOdds, formatOdds, potentialReturn } from '@betpro/shared';
import { useBetSlip } from './context';

function SlipBody({ onClose }: { onClose?: () => void }) {
  const { selections, remove, clear } = useBetSlip();
  const [stake, setStake] = useState('');

  const totalOdds = accumulatorOdds(selections.map((s) => s.odds));
  const stakeNum = Number(stake);
  const returns = potentialReturn(stakeNum, totalOdds);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <ReceiptText className="size-5 text-brand-600" aria-hidden />
        <h2 className="text-lg font-bold">Bet slip</h2>
        {selections.length > 0 && (
          <span className="rounded-full bg-brand-600 px-2 py-0.5 text-xs font-bold text-white">{selections.length}</span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {selections.length > 0 && (
            <button onClick={clear} className="rounded-lg px-2 py-1 text-sm font-semibold text-muted hover:bg-surface hover:text-ink">
              Clear all
            </button>
          )}
          {onClose && (
            <button onClick={onClose} className="grid size-9 place-items-center rounded-lg hover:bg-surface" aria-label="Close bet slip">
              <X className="size-5" />
            </button>
          )}
        </div>
      </div>

      {selections.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <span className="grid size-14 place-items-center rounded-full bg-brand-50 text-brand-600">
            <ReceiptText className="size-7" aria-hidden />
          </span>
          <p className="font-semibold">Your bet slip is empty</p>
          <p className="text-sm text-muted">Tap the odds on any match to add a selection.</p>
        </div>
      ) : (
        <>
          <ul className="flex-1 divide-y divide-line overflow-y-auto">
            {selections.map((s) => (
              <li key={s.selectionId} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{s.selectionName}</p>
                  <p className="truncate text-sm text-muted">{s.marketName}</p>
                  <p className="truncate text-sm text-muted">{s.eventName}</p>
                </div>
                <span className="font-bold tabular-nums">{formatOdds(s.odds)}</span>
                <button onClick={() => remove(s.selectionId)} className="text-muted hover:text-red-600" aria-label={`Remove ${s.selectionName}`}>
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
          <div className="space-y-3 border-t border-line bg-surface/60 p-4">
            <div className="flex justify-between text-sm">
              <span className="text-muted">{selections.length > 1 ? `Multiple (${selections.length} legs)` : 'Single'} · Total odds</span>
              <span className="font-bold tabular-nums">{formatOdds(totalOdds)}</span>
            </div>
            <label className="block">
              <span className="text-sm font-semibold">Stake</span>
              <input
                inputMode="decimal"
                value={stake}
                onChange={(e) => setStake(e.target.value.replace(/[^0-9.]/g, '').slice(0, 10))}
                placeholder="0.00"
                className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-lg font-semibold tabular-nums outline-none focus:border-brand-500"
              />
            </label>
            <div className="flex justify-between">
              <span className="text-muted">Potential return</span>
              <span className="text-lg font-bold tabular-nums">{returns.toFixed(2)}</span>
            </div>
            <Link
              href="/login"
              onClick={onClose}
              className="block rounded-xl bg-go-600 py-3 text-center font-bold text-white hover:bg-go-700"
            >
              Log in to place bet
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

/** Always-visible slip on large screens. */
export function BetSlipPanel() {
  return (
    <aside className="hidden lg:block">
      <div className="sticky top-22 h-[calc(100vh-7rem)] overflow-hidden rounded-2xl border border-line bg-white">
        <SlipBody />
      </div>
    </aside>
  );
}

/** Bottom sheet on mobile, opened from the bottom navigation. */
export function BetSlipSheet() {
  const { open, setOpen } = useBetSlip();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, setOpen]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Bet slip">
      <button className="absolute inset-0 bg-navy-900/50" aria-label="Close bet slip" onClick={() => setOpen(false)} />
      <div className="pb-safe absolute inset-x-0 bottom-0 h-[80vh] overflow-hidden rounded-t-3xl bg-white shadow-2xl">
        <SlipBody onClose={() => setOpen(false)} />
      </div>
    </div>
  );
}

/** Strip above the bottom navigation summarising the slip (mobile only). */
export function SlipBanner() {
  const { selections, setOpen } = useBetSlip();
  const n = selections.length;
  return (
    // Extra bottom padding keeps the text clear of the raised bet-slip button in the nav.
    <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 bg-brand-600 pb-5 lg:hidden">
      {n === 0 ? (
        <p className="py-2 text-center text-sm font-semibold text-white">Tap any odds to build your bet slip</p>
      ) : (
        <button onClick={() => setOpen(true)} className="flex w-full items-center justify-center gap-2 py-2 text-sm font-semibold text-white">
          {n} selection{n > 1 ? 's' : ''} · Total odds {formatOdds(accumulatorOdds(selections.map((s) => s.odds)))}
          <ChevronUp className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronUp, Trash2, X } from 'lucide-react';
import { placeZoomBetAction } from '@/app/zoom-football/actions';
import { fmtOdds, usd } from './parts';
import type { SlipLeg } from './types';

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** The Zoom Football bet slip: one pick per match, combined into one bet. */
export function ZoomSlip({ legs, remove, clear, now, signedIn, onPlaced, product = 'zoom', title = 'Zoom slip', loginPath = '/zoom-football' }: { legs: SlipLeg[]; remove: (matchId: number) => void; clear: () => void; now: number; signedIn: boolean; onPlaced: () => void; product?: 'zoom' | 'virtual'; title?: string; loginPath?: string }) {
  const [open, setOpen] = useState(false);
  const [stake, setStake] = useState('1');
  const [msg, setMsg] = useState<{ ok?: string; error?: string; needsLogin?: boolean } | null>(null);
  const [requestId, setRequestId] = useState(newId);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (legs.length === 0 && !msg?.ok) return null;
  const closed = legs.filter((l) => Date.parse(l.kickoffAt) - now <= 5000);
  const total = legs.reduce((a, l) => a * (l.odds / 1000), 1);
  const stakeCents = Math.round(Number(stake) * 100);
  const win = Number.isFinite(stakeCents) && stakeCents > 0 ? Math.floor(stakeCents * total) : 0;
  const place = () =>
    start(async () => {
      setMsg(null);
      const r = await placeZoomBetAction({ legs: legs.map((l) => ({ matchId: l.matchId, market: l.market, pick: l.pick })), stakeCents, requestId, product });
      setMsg(r);
      if (r.ok) {
        setRequestId(newId());
        clear();
        onPlaced();
        router.refresh();
      }
    });
  return (
    <div className="fixed inset-x-0 bottom-[78px] z-40 px-3 lg:bottom-4 lg:left-auto lg:right-4 lg:w-96 lg:px-0">
      <section aria-label={`${title.replace(/ slip$/, '')} bet slip`} className="overflow-hidden rounded-2xl bg-navy-900 text-white shadow-2xl shadow-black/40 ring-1 ring-white/10">
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-4 py-2.5 text-left">
          <span className="grid size-6 place-items-center rounded-full bg-go-600 text-xs font-black">{legs.length}</span>
          <span className="flex-1 text-sm font-bold">{title}{legs.length > 0 && <> · odds {total.toFixed(2)}</>}</span>
          {open ? <ChevronDown className="size-5" aria-hidden /> : <ChevronUp className="size-5" aria-hidden />}
        </button>
        {(open || msg) && (
          <div className="max-h-[55dvh] overflow-y-auto border-t border-white/10 bg-white p-3 text-ink">
            {msg?.ok && <p role="status" className="mb-2 rounded-xl bg-green-50 p-3 text-sm text-green-800">{msg.ok}</p>}
            {msg?.error && (
              <p role="alert" className="mb-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">
                {msg.error} {msg.needsLogin && <Link href={`/login?next=${loginPath}`} className="font-bold underline">Log in</Link>}
              </p>
            )}
            {legs.length > 0 && (
              <>
                <ul className="divide-y divide-line">
                  {legs.map((l) => (
                    <li key={l.matchId} className="flex items-start gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{l.pickLabel}</p>
                        <p className="truncate text-xs text-muted">{l.matchLabel}</p>
                        {closed.some((c) => c.matchId === l.matchId) && <p className="text-xs font-semibold text-red-600">Betting closed: remove it</p>}
                      </div>
                      <span className="font-bold tabular-nums">{fmtOdds(l.odds)}</span>
                      <button type="button" onClick={() => remove(l.matchId)} aria-label={`Remove ${l.pickLabel}`} className="rounded p-1 text-muted hover:bg-surface">
                        <X className="size-4" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex items-end gap-2">
                  <label className="flex-1 text-xs font-semibold">
                    Stake ($)
                    <input value={stake} onChange={(e) => setStake(e.target.value)} inputMode="decimal" type="number" min={0.01} step={0.01} className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-base" />
                  </label>
                  <div className="text-right">
                    <p className="text-xs text-muted">Possible win</p>
                    <p className="text-lg font-black tabular-nums text-go-700" data-testid="zoom-possible-win">{usd(win)}</p>
                  </div>
                </div>
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={clear} className="flex items-center gap-1 rounded-xl border border-line px-3 py-2.5 text-sm font-semibold">
                    <Trash2 className="size-4" aria-hidden /> Clear
                  </button>
                  {signedIn ? (
                    <button type="button" disabled={pending || closed.length > 0 || win <= 0} onClick={place} className="flex-1 rounded-xl bg-go-600 py-2.5 font-bold text-white disabled:opacity-50">
                      {pending ? 'Placing…' : `Place bet ${stakeCents > 0 ? usd(stakeCents) : ''}`}
                    </button>
                  ) : (
                    <Link href={`/login?next=${loginPath}`} className="flex-1 rounded-xl bg-go-600 py-2.5 text-center font-bold text-white">
                      Log in to bet
                    </Link>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

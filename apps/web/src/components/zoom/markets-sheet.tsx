'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ZOOM_MARKETS } from '@betpro/shared/zoom';
import { fmtOdds, OddsButton, TeamBadge } from './parts';
import type { SlipLeg, ZoomMatchView, ZoomRoundView } from './types';

type MatchDetail = ZoomMatchView & { round: Omit<ZoomRoundView, 'matches'> };

/** Every market of one match, in a panel over the page. */
export function MarketsSheet({ matchId, onClose, slip, toggle, now, product = 'zoom' }: { matchId: number; onClose: () => void; slip: SlipLeg[]; toggle: (l: SlipLeg) => void; now: number; product?: 'zoom' | 'virtual' }) {
  const [m, setM] = useState<MatchDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/zoom-football/feed?view=match&id=${matchId}&product=${product}`, { cache: 'no-store' })
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json().catch(() => ({}))).message ?? 'Could not load the match'))))
      .then((d) => live && setM(d))
      .catch((e: Error) => live && setError(e.message));
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => {
      live = false;
      window.removeEventListener('keydown', esc);
    };
  }, [matchId, onClose, product]);
  const open = m ? m.round.bettingOpen && Date.parse(m.round.kickoffAt) - now > 5000 : false;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="All markets" className="max-h-[88dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-white px-4 py-3">
          {m ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <TeamBadge team={m.home} />
              <span className="truncate font-bold">{m.home.name} v {m.away.name}</span>
              <TeamBadge team={m.away} />
            </div>
          ) : (
            <span className="flex-1 font-bold">Loading…</span>
          )}
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-surface">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        {error && <p role="alert" className="m-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {m && (
          <div className="space-y-3 p-4">
            {!open && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Betting on this match has closed.</p>}
            {ZOOM_MARKETS.map((mk) => (
              <section key={mk.key} aria-label={mk.name}>
                <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-muted">{mk.name}</h3>
                <div className={`grid gap-1.5 ${mk.picks.length >= 9 ? 'grid-cols-3 sm:grid-cols-5' : mk.picks.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  {mk.picks.map((p) => {
                    const odds = m.odds[mk.key]?.[p.key];
                    const selected = slip.some((l) => l.matchId === m.id && l.market === mk.key && l.pick === p.key);
                    const label = p.label === 'Home' ? m.home.short : p.label === 'Away' ? m.away.short : p.label;
                    return (
                      <OddsButton
                        key={p.key}
                        label={label}
                        odds={odds}
                        selected={selected}
                        disabled={!open}
                        ariaLabel={`${mk.name}: ${p.label} at ${fmtOdds(odds ?? 0)}`}
                        onClick={() =>
                          toggle({
                            matchId: m.id,
                            roundId: m.roundId,
                            kickoffAt: m.round.kickoffAt,
                            market: mk.key,
                            pick: p.key,
                            odds: odds ?? 0,
                            matchLabel: `${m.home.name} v ${m.away.name}`,
                            pickLabel: `${mk.name}: ${p.label}`,
                          })
                        }
                      />
                    );
                  })}
                </div>
              </section>
            ))}
            <p className="break-all text-[11px] text-muted">
              Result fingerprint (SHA-256): <code>{m.seedHash}</code>. The result was fixed when this round was scheduled; the secret seed is shown after full time so anyone can check it.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

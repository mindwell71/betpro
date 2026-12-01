'use client';

import { useEffect, useState, useTransition } from 'react';
import { Layers, X } from 'lucide-react';
import { COMBINABLE_MARKETS, formatOdds, type Market, type MatchDetail } from '@betpro/shared';
import { matchMarketsAction, quoteCombinedAction, type ComboQuote } from '@/app/bets/actions';
import { useBetSlip } from './bet-slip/context';

type Pick = { selectionId: number; marketName: string; selectionName: string; label: string; odds: number };

const pickName = (m: Pick['label'], s: { name: string }, home: string, away: string) => (m === '1' ? home : m === '2' ? away : s.name);

/**
 * The COMBINED button: pick 2 or 3 markets from this match (one option per market); they form
 * ONE selection with one price, calculated by the server from how the picks go together.
 */
export function CombinedButton({ matchId, home, away, markets, size = 'sm' }: { matchId: number; home: string; away: string; markets?: Market[]; size?: 'sm' | 'md' }) {
  const { addCombo, setOpen: openSlip, limits } = useBetSlip();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Market[] | null>(markets ?? null);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [quote, setQuote] = useState<ComboQuote | null>(null);
  const [loading, start] = useTransition();
  useEffect(() => {
    if (!open || list) return;
    void matchMarketsAction(matchId).then((m: MatchDetail | null) => setList(m?.markets ?? []));
  }, [open, list, matchId]);

  const chosen = Object.values(picks);
  useEffect(() => {
    if (chosen.length < 2) return setQuote(null);
    start(async () => setQuote(await quoteCombinedAction(chosen.map((c) => c.selectionId))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(chosen.map((c) => c.selectionId))]);

  const combinable = (list ?? []).filter((m) => (COMBINABLE_MARKETS as readonly string[]).includes(m.key));
  const toggle = (m: Market, s: Market['selections'][number]) =>
    setPicks((p) => {
      const next = { ...p };
      if (next[m.key]?.selectionId === s.id) delete next[m.key];
      else next[m.key] = { selectionId: s.id, marketName: m.name, selectionName: pickName(s.label, s, home, away), label: s.label, odds: s.odds };
      return next;
    });
  const add = () => {
    if (!quote?.ok) return;
    addCombo({ eventId: matchId, eventName: `${home} vs ${away}`, odds: quote.odds, legs: chosen });
    setOpen(false);
    setPicks({});
    openSlip(true);
  };

  // Staff can switch COMBINED off in Betting settings.
  if (limits.combinedEnabled === false) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex items-center justify-center gap-1 rounded-lg border border-navy-900 font-bold tracking-wide text-navy-900 hover:bg-navy-900 hover:text-white ${size === 'sm' ? 'h-7 px-2 text-[11px]' : 'h-9 px-3 text-xs'}`}
        aria-label={`COMBINED: pick several markets on ${home} vs ${away}`}
      >
        <Layers className="size-3.5" aria-hidden /> COMBINED
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={`COMBINED on ${home} vs ${away}`} className="fixed inset-0 z-[60] flex items-end justify-center bg-navy-900/50 sm:items-center" onClick={() => setOpen(false)}>
          <div className="pb-safe max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 shadow-xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-1 flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-lg font-bold"><Layers className="size-5 text-brand-600" aria-hidden /> COMBINED</h2>
              <button onClick={() => setOpen(false)} className="grid size-9 place-items-center rounded-lg hover:bg-surface" aria-label="Close">
                <X className="size-5" />
              </button>
            </div>
            <p className="text-sm text-muted">{home} vs {away}: pick 2 or 3 markets. They become ONE selection with one price.</p>
            {!list ? (
              <p className="py-8 text-center text-sm text-muted">Loading markets…</p>
            ) : combinable.length < 2 ? (
              <p className="py-8 text-center text-sm text-muted">COMBINED isn&apos;t available for this match yet.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {combinable.map((m) => (
                  <section key={m.id} aria-label={m.name}>
                    <h3 className="mb-1.5 text-sm font-bold">{m.name}</h3>
                    <div className={`grid gap-1.5 ${m.selections.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                      {m.selections.map((s) => {
                        const on = picks[m.key]?.selectionId === s.id;
                        const name = pickName(s.label, s, home, away);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            disabled={s.locked}
                            aria-pressed={on}
                            aria-label={`${name}${on ? ', picked' : ''}`}
                            onClick={() => toggle(m, s)}
                            className={`flex h-11 items-center justify-between rounded-xl px-3 text-sm ${on ? 'bg-brand-600 text-white' : 'bg-brand-50 hover:bg-brand-100'} disabled:opacity-40`}
                          >
                            <span className={`truncate font-semibold ${on ? 'text-white/90' : 'text-muted'}`}>{name}</span>
                            <span className="font-bold tabular-nums">{formatOdds(s.odds)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}
            <div className="mt-4 rounded-2xl bg-surface p-3" aria-live="polite">
              {chosen.length < 2 ? (
                <p className="text-sm text-muted">{chosen.length === 0 ? 'Pick at least 2 markets.' : 'Pick one more market.'}</p>
              ) : loading || !quote ? (
                <p className="text-sm text-muted">Calculating price…</p>
              ) : quote.ok ? (
                <p className="flex items-baseline justify-between text-sm">
                  <span className="font-bold text-brand-700">{quote.selections} Selections</span>
                  <span>
                    Combined odds <b className="text-lg tabular-nums">{formatOdds(quote.odds)}</b>
                  </span>
                </p>
              ) : (
                <p role="alert" className="text-sm font-semibold text-red-700">{quote.message}</p>
              )}
            </div>
            <button
              onClick={add}
              disabled={!quote?.ok || loading || chosen.length < 2}
              className="mt-3 w-full rounded-xl bg-go-600 py-3 font-bold text-white disabled:opacity-50"
            >
              Add COMBINED to bet slip
            </button>
          </div>
        </div>
      )}
    </>
  );
}

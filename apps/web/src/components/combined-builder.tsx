'use client';

import { useEffect, useState } from 'react';
import { ChevronUp, Info, Layers, X } from 'lucide-react';
import type { MatchDetail } from '@betpro/shared';
import { formatOdds } from '@betpro/shared/odds';
import { matchMarketsAction } from '@/app/bets/actions';
import { useBetSlip } from './bet-slip/context';
import { oddsRing } from '@/components/odds-ring';

type Tables = NonNullable<MatchDetail['combinedTables']>;
type Cell = NonNullable<Tables[number]['rows'][number]['cells'][number]>;

const HELP: Record<string, string> = {
  '1x2_ou': 'Pick the result (1 = home win, X = draw, 2 = away win) and the goals: Under = fewer goals than the line, Over = more. Both must happen.',
  dc_ou: 'Pick two of the three results (1X = home or draw, X2 = draw or away, 12 = home or away) and the goals: Under or Over the line.',
  '1x2_btts': 'Pick the result and whether both teams score: Yes = both score, No = at least one team does not score.',
  dc_btts: 'Pick two of the three results and whether both teams score: Yes or No.',
  btts_ou: 'Pick whether both teams score (Yes or No) and the goals: Under or Over 2.5.',
};

/** The green "CO" (COMBINED) badge. */
function CoBadge() {
  return (
    <span className="rounded-full bg-green-600 px-2 py-0.5 text-xs font-black tracking-wider text-white ring-2 ring-green-600/30" title="COMBINED">
      CO
    </span>
  );
}

/**
 * Ready-made COMBINED bets for one match, grouped like "Result + Goals": each cell is ONE
 * selection made of two picks from this match, with one price worked out by the server.
 */
export function CombinedTables({ matchId, eventName, startsAt, tables, onPicked }: { matchId: number; eventName: string; startsAt?: string; tables: Tables; onPicked?: () => void }) {
  const { combos, addCombo, removeCombo, limits } = useBetSlip();
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [help, setHelp] = useState<string | null>(null);
  if (limits.combinedEnabled === false || tables.length === 0) return null;

  const inSlip = combos.find((c) => c.eventId === matchId);
  const key = (ids: number[]) => [...ids].sort((a, b) => a - b).join(',');
  const pickedKey = inSlip ? key(inSlip.legs.map((l) => l.selectionId)) : null;
  const pick = (c: Cell) => {
    if (pickedKey === key(c.legs.map((l) => l.selectionId))) return removeCombo(matchId);
    addCombo({ eventId: matchId, eventName, startsAt, odds: c.odds, legs: c.legs.map(({ selectionId, marketKey, marketName, selectionName, label, odds }) => ({ selectionId, marketKey, marketName, selectionName, label, odds })) });
    onPicked?.();
  };

  return (
    <div className="space-y-3">
      {tables.map((t) => {
        const isClosed = closed[t.key];
        const cols = Math.max(...t.rows.map((r) => r.cells.length));
        return (
          <section key={t.key} className="overflow-hidden rounded-xl border border-gray-300 bg-white" aria-label={t.title}>
            <header className="flex items-center gap-2 bg-gray-200 px-3 py-2.5">
              <h3 className="text-[15px] font-bold tracking-tight text-navy-900">{t.title}</h3>
              <button type="button" onClick={() => setHelp(help === t.key ? null : t.key)} className="grid size-6 place-items-center rounded-full text-navy-900" aria-label={`What is ${t.title}?`} aria-expanded={help === t.key}>
                <Info className="size-5 fill-navy-900 text-gray-200" aria-hidden />
              </button>
              <span className="ml-auto flex items-center gap-3">
                <CoBadge />
                <button type="button" onClick={() => setClosed((c) => ({ ...c, [t.key]: !c[t.key] }))} aria-label={isClosed ? `Show ${t.title}` : `Hide ${t.title}`} aria-expanded={!isClosed} className="grid size-7 place-items-center text-gray-500">
                  <ChevronUp className={`size-6 transition-transform ${isClosed ? 'rotate-180' : ''}`} aria-hidden />
                </button>
              </span>
            </header>
            {help === t.key && <p className="border-b border-gray-300 bg-gray-50 px-3 py-2 text-xs text-muted">{HELP[t.key]} One price for both picks.</p>}
            {!isClosed && (
              <div role="table" aria-label={t.title}>
                {t.rows.map((r, i) => (
                  <div role="row" key={i} className={`grid border-t border-gray-300 first:border-t-0 ${t.lineColumn ? 'grid-cols-[2.1rem_1fr] sm:grid-cols-[2.6rem_1fr]' : ''}`}>
                    {t.lineColumn && (
                      <span role="rowheader" className="flex items-center bg-gray-200 pl-1.5 text-[13px] tabular-nums text-navy-900 sm:pl-2 sm:text-[15px]">
                        {r.line}
                      </span>
                    )}
                    <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                      {r.cells.map((c, j) => {
                        if (!c)
                          return (
                            <span role="cell" key={j} className="flex h-12 items-center justify-center border-l border-gray-300 text-muted first:border-l-0">
                              –
                            </span>
                          );
                        const on = pickedKey === key(c.legs.map((l) => l.selectionId));
                        return (
                          <div role="cell" key={j} className="min-w-0 border-l border-gray-300 first:border-l-0">
                            <button
                              type="button"
                              onClick={() => pick(c)}
                              aria-pressed={on}
                              aria-label={`${c.label} at ${formatOdds(c.odds)}: ${c.legs.map((l) => l.selectionName).join(' and ')}`}
                              className={`flex h-12 w-full min-w-0 items-center justify-between gap-0.5 px-1 text-[12px] sm:gap-1 sm:px-3 sm:text-[15px] ${on ? 'bg-brand-600 text-white' : 'text-navy-900 hover:bg-brand-50'}`}
                            >
                              <span className="truncate">{c.label}</span>
                              <span className={`${oddsRing(on, 'xs')} text-[12px] sm:text-[15px]`}>{formatOdds(c.odds)}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** The COMBINED button on a match: opens that match's ready-made COMBINED tables. */
export function CombinedButton({ matchId, home, away, startsAt, size = 'sm' }: { matchId: number; home: string; away: string; startsAt?: string; size?: 'sm' | 'md' }) {
  const { setOpen: openSlip, limits } = useBetSlip();
  const [open, setOpen] = useState(false);
  const [tables, setTables] = useState<Tables | null>(null);
  useEffect(() => {
    if (!open) return;
    void matchMarketsAction(matchId).then((m: MatchDetail | null) => setTables(m?.combinedTables ?? []));
  }, [open, matchId]);

  // Staff can switch COMBINED off in Betting settings.
  if (limits.combinedEnabled === false) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex items-center justify-center gap-1 rounded-lg border border-navy-900 font-bold tracking-wide text-navy-900 hover:bg-navy-900 hover:text-white ${size === 'sm' ? 'h-7 px-2 text-[11px]' : 'h-9 px-3 text-xs'}`}
        aria-label={`COMBINED bets on ${home} vs ${away}`}
      >
        <Layers className="size-3.5" aria-hidden /> COMBINED
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={`COMBINED on ${home} vs ${away}`} className="fixed inset-0 z-[60] flex items-end justify-center bg-navy-900/50 sm:items-center" onClick={() => setOpen(false)}>
          <div className="pb-safe max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-3 shadow-xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between px-1">
              <div>
                <h2 className="flex items-center gap-1.5 text-lg font-bold">
                  <Layers className="size-5 text-brand-600" aria-hidden /> COMBINED
                </h2>
                <p className="text-sm text-muted">
                  {home} vs {away}
                </p>
              </div>
              <button onClick={() => setOpen(false)} className="grid size-9 place-items-center rounded-lg hover:bg-surface" aria-label="Close">
                <X className="size-5" />
              </button>
            </div>
            {!tables ? (
              <p className="py-8 text-center text-sm text-muted">Loading…</p>
            ) : tables.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted">COMBINED isn&apos;t available for this match yet.</p>
            ) : (
              <CombinedTables
                matchId={matchId}
                eventName={`${home} vs ${away}`}
                startsAt={startsAt}
                tables={tables}
                onPicked={() => {
                  setOpen(false);
                  openSlip(true);
                }}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}

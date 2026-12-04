'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import type { SlipSelection } from './bet-slip/context';
import { OddsButton } from './odds-button';

export interface BrowserMarket {
  id: number;
  key: string;
  name: string;
  group: string;
  /** Settled by staff after the match (no automatic rule). */
  staff?: boolean;
  items: { selection: SlipSelection; locked: boolean }[];
}

/** The match page's markets: section tabs (Main, Goals, Halves…) and a search box. */
export function MarketBrowser({ markets, groups, combined }: { markets: BrowserMarket[]; groups: { id: string; name: string }[]; combined?: ReactNode }) {
  const [group, setGroup] = useState('all');
  const [q, setQ] = useState('');
  // Every tab that has something to show; COMBINED when the match has COMBINED tables.
  const present = groups.filter((g) => (g.id === 'combined' ? Boolean(combined) : markets.some((m) => m.group === g.id)));
  const query = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      markets.filter(
        (m) =>
          (group === 'all' || m.group === group) &&
          group !== 'combined' &&
          (!query || m.name.toLowerCase().includes(query) || m.items.some((i) => i.selection.selectionName.toLowerCase().includes(query))),
      ),
    [markets, group, query],
  );

  // Long option names (e.g. player names) get wider buttons.
  // Two across for every market, so no option name is ever cut (long names wrap onto a second line).
  // Only very short options (1, X, 2, 1X…) sit three across.
  const cols = (m: BrowserMarket) => {
    const longest = Math.max(...m.items.map((i) => (i.selection.display ?? i.selection.label).length));
    return longest <= 3 && (m.items.length === 3 || m.items.length > 4) ? 'grid-cols-3' : 'grid-cols-2';
  };
  const card = (market: BrowserMarket) => (
    <section key={market.id} className="rounded-2xl bg-white p-3 ring-1 ring-line" aria-label={market.name}>
      <h2 className="mb-2 flex items-start justify-between gap-2 text-sm font-bold">
        {market.name}
        {market.staff && (
          <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-muted" title="Settled by our team after the match. Before kick-off only; no cash out.">
            Settled by our team
          </span>
        )}
      </h2>
      <div className={`grid gap-1.5 ${cols(market)}`}>
        {market.items.map((s) => (
          <OddsButton key={s.selection.selectionId} selection={s.selection} locked={s.locked} />
        ))}
      </div>
    </section>
  );

  const chip = (id: string, name: string) => (
    <button
      key={id}
      type="button"
      onClick={() => setGroup(id)}
      aria-pressed={group === id}
      className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold uppercase tracking-wide transition-colors ${group === id ? 'bg-go-600 text-white' : 'bg-gray-200 text-ink hover:bg-gray-300'}`}
    >
      {name}
    </button>
  );

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-line focus-within:ring-2 focus-within:ring-brand-500">
        <Search className="size-4 shrink-0 text-muted" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search markets (e.g. handicap, 2.5, correct score)"
          aria-label="Search betting markets"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
        />
        {q && (
          <button type="button" onClick={() => setQ('')} aria-label="Clear search" className="text-muted hover:text-ink">
            <X className="size-4" aria-hidden />
          </button>
        )}
      </label>
      {/* The tab row: swipe sideways and tap to go straight to a kind of market. */}
      <nav className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0" aria-label="Market sections">
        {chip('all', `All (${markets.length})`)}
        {present.map((g) => chip(g.id, g.name))}
      </nav>
      {shown.length === 0 && query && <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">No markets match “{q}”.</p>}
      {shown.length === 0 && group !== 'combined' && !query && <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">No markets in this section right now.</p>}
      {shown.map(card)}
      {/* Ready-made COMBINED bets: after the normal markets, or on their own under the COMBINED tab. */}
      {!query && (group === 'all' || group === 'combined') && combined}
    </div>
  );
}

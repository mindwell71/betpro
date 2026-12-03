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
  items: { selection: SlipSelection; locked: boolean }[];
}

/** The match page's markets: section tabs (Main, Goals, Halves…) and a search box. */
export function MarketBrowser({ markets, groups, combined }: { markets: BrowserMarket[]; groups: { id: string; name: string }[]; combined?: ReactNode }) {
  const [group, setGroup] = useState('all');
  const [q, setQ] = useState('');
  const present = groups.filter((g) => markets.some((m) => m.group === g.id));
  const query = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      markets.filter(
        (m) =>
          (group === 'all' || m.group === group) &&
          (!query || m.name.toLowerCase().includes(query) || m.items.some((i) => i.selection.selectionName.toLowerCase().includes(query))),
      ),
    [markets, group, query],
  );

  const chip = (id: string, name: string) => (
    <button
      key={id}
      type="button"
      onClick={() => setGroup(id)}
      aria-pressed={group === id}
      className={`shrink-0 rounded-xl px-3.5 py-1.5 text-sm font-semibold transition-colors ${group === id ? 'bg-brand-600 text-white' : 'bg-brand-50 text-ink hover:bg-brand-100'}`}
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
      {present.length > 1 && (
        <nav className="no-scrollbar flex gap-1.5 overflow-x-auto" aria-label="Market sections">
          {chip('all', `All (${markets.length})`)}
          {present.map((g) => chip(g.id, g.name))}
        </nav>
      )}
      {shown.length === 0 && <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">No markets match “{q}”.</p>}
      {shown.map((market, i) => (
        <div key={market.id} className="space-y-3">
          <section className="rounded-2xl bg-white p-3 ring-1 ring-line" aria-label={market.name}>
            <h2 className="mb-2 text-sm font-bold">{market.name}</h2>
            <div className={`grid gap-1.5 ${market.items.length === 3 || market.items.length > 4 ? 'grid-cols-3' : 'grid-cols-2'}`}>
              {market.items.map((s) => (
                <OddsButton key={s.selection.selectionId} selection={s.selection} locked={s.locked} />
              ))}
            </div>
          </section>
          {/* Ready-made COMBINED bets right after the match result. */}
          {i === 0 && market.key === '1x2' && !query && combined}
        </div>
      ))}
    </div>
  );
}

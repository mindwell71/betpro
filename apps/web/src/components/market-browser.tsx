'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Info, Search, X } from 'lucide-react';
import { marketInfo } from '@betpro/shared';
import type { SlipSelection } from './bet-slip/context';
import { OddsButton } from './odds-button';

export interface BrowserMarket {
  id: number;
  key: string;
  name: string;
  group: string;
  items: { selection: SlipSelection; locked: boolean }[];
  /** Over/under lines shown together as one table (see groupLines). */
  lines?: { line: number; under?: Item; over?: Item }[];
}
type Item = { selection: SlipSelection; locked: boolean };

/** Families of over/under lines (2.5 → over_under_2_5…), each shown as one table. */
const LINE_FAMILIES: RegExp[] = [/^(over_under)_(\d{1,2})_5$/, /^(over_under_1h)_(\d{1,2})_5$/, /^(over_under_2h)_(\d{1,2})_5$/, /^(home_total)_(\d{1,2})_5$/, /^(away_total)_(\d{1,2})_5$/];

/**
 * Puts each family's lines (Total goals 0.5, 1.5, 2.5…) into one market with a row per line, in
 * the place of its first line. Everything else stays as it is.
 */
export function groupLines(markets: BrowserMarket[]): BrowserMarket[] {
  const out: BrowserMarket[] = [];
  const tables = new Map<string, BrowserMarket>();
  for (const m of markets) {
    const fam = LINE_FAMILIES.map((re) => re.exec(m.key)).find(Boolean);
    const under = m.items.find((i) => i.selection.label === 'Under');
    const over = m.items.find((i) => i.selection.label === 'Over');
    if (!fam || (!under && !over)) {
      out.push(m);
      continue;
    }
    const line = Number(fam[2]) + 0.5;
    const row = {
      line,
      under: under && { ...under, selection: { ...under.selection, display: `under  ${line}` } },
      over: over && { ...over, selection: { ...over.selection, display: `over  ${line}` } },
    };
    let t = tables.get(fam[1]!);
    if (!t) {
      t = { ...m, key: fam[1]!, name: m.name.replace(/\s*[\d.]+$/, ''), items: [], lines: [] };
      tables.set(fam[1]!, t);
      out.push(t);
    }
    t.items.push(...m.items);
    t.lines!.push(row);
  }
  for (const t of tables.values()) t.lines!.sort((a, b) => a.line - b.line);
  return out;
}

/** A market's name with an ⓘ button; tapping it shows how the market works. */
function MarketHeading({ market, className = '' }: { market: BrowserMarket; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = `market-info-${market.id}`;
  return (
    <div className={className}>
      <h2 className="flex items-start justify-between gap-2 text-sm font-bold">
        <span>{market.name}</span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={id}
          aria-label={`How ${market.name} works`}
          className={`-m-1 shrink-0 rounded-full p-1 transition-colors ${open ? 'text-brand-600' : 'text-muted hover:text-ink'}`}
        >
          <Info className="size-4" aria-hidden />
        </button>
      </h2>
      {open && (
        <p id={id} role="note" className="mt-1.5 rounded-lg bg-surface px-2.5 py-2 text-xs font-normal leading-relaxed text-ink">
          {marketInfo(market.key, market.name)}
        </p>
      )}
    </div>
  );
}

/** The match page's markets: section tabs (Main, Goals, Halves…) and a search box. */
export function MarketBrowser({ markets: all, groups, combined }: { markets: BrowserMarket[]; groups: { id: string; name: string }[]; combined?: ReactNode }) {
  const markets = useMemo(() => groupLines(all), [all]);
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
  const card = (market: BrowserMarket) => (market.lines ? linesTable(market) : marketCard(market));

  /** Over/under lines of one kind in one table: a row per line, under on the left, over on the right. */
  const linesTable = (market: BrowserMarket) => (
    <section key={market.id} className="overflow-hidden rounded-2xl bg-white ring-1 ring-line" aria-label={market.name}>
      <MarketHeading market={market} className="px-3 pb-2 pt-3" />
      <div className="divide-y divide-line border-t border-line">
        {market.lines!.map((row) => (
          <div key={row.line} className="grid grid-cols-2 divide-x divide-line">
            {[row.under, row.over].map((it, i) =>
              it ? <OddsButton key={it.selection.selectionId} selection={it.selection} locked={it.locked} size="row" /> : <span key={i} className="h-12 bg-surface" aria-hidden />,
            )}
          </div>
        ))}
      </div>
    </section>
  );

  const marketCard = (market: BrowserMarket) => (
    <section key={market.id} className="rounded-2xl bg-white p-3 ring-1 ring-line" aria-label={market.name}>
      <MarketHeading market={market} className="mb-2" />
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
        {chip('all', `All (${all.length})`)}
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

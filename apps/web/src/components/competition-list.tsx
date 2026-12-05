'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, Globe2, Search, Star, X } from 'lucide-react';
import type { Competition } from '@betpro/shared';

const INTERNATIONAL = 'International';

/** A square tick box (a real checkbox underneath, for keyboards and screen readers). */
function Tick({ checked, mixed = false, onChange, label }: { checked: boolean; mixed?: boolean; onChange: () => void; label: string }) {
  return (
    <label className="relative grid size-6 shrink-0 cursor-pointer place-items-center">
      <input type="checkbox" checked={checked} onChange={onChange} aria-label={label} aria-checked={mixed ? 'mixed' : checked} className="peer absolute inset-0 cursor-pointer opacity-0" />
      <span
        className={`grid size-5 place-items-center rounded-md border-2 transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500 ${
          checked || mixed ? 'border-brand-600 bg-brand-600 text-white' : 'border-muted/60 bg-white'
        }`}
        aria-hidden
      >
        {checked ? <Check className="size-3.5" strokeWidth={3.5} /> : mixed ? <span className="h-0.5 w-2.5 rounded bg-white" /> : null}
      </span>
    </label>
  );
}

function LeagueRow({ c, picked, toggle, showCountry }: { c: Competition; picked: boolean; toggle: () => void; showCountry?: boolean }) {
  return (
    <li className={`flex items-center gap-3 px-4 py-2.5 ${picked ? 'bg-brand-50' : ''}`}>
      <Tick checked={picked} onChange={toggle} label={`Pick ${c.name}`} />
      <Link href={`/sports/${c.sportSlug}?competition=${c.id}`} className="flex min-w-0 flex-1 items-center gap-2.5 hover:text-brand-600">
        {c.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.logoUrl} alt="" width={22} height={22} loading="lazy" className="size-5.5 shrink-0 object-contain" />
        ) : null}
        <span className="min-w-0">
          <span className="flex items-center gap-1 truncate text-[15px] font-semibold uppercase tracking-wide">
            {c.top && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-400" aria-label="Top league" />}
            <span className="truncate">{c.name}</span>
          </span>
          {showCountry && c.countryName && <span className="block truncate text-xs text-muted">{c.countryName}</span>}
        </span>
      </Link>
      <span className="shrink-0 text-sm font-semibold tabular-nums text-muted">({c.eventCount})</span>
    </li>
  );
}

/**
 * Leagues, or countries with their leagues (folding groups with match counts). Players tick
 * leagues, or a whole country, then "Show matches" opens one list with just those leagues.
 */
export function CompetitionList({ competitions, groupByCountry = false }: { competitions: Competition[]; groupByCountry?: boolean }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const query = q.trim().toLowerCase();
  const list = query ? competitions.filter((c) => c.name.toLowerCase().includes(query) || (c.countryName ?? INTERNATIONAL).toLowerCase().includes(query)) : competitions;

  // International first, then countries A–Z; within a country, top leagues and the busiest first.
  const groups = useMemo(() => {
    const map = new Map<string, { flag: string | null; comps: Competition[] }>();
    for (const c of list) {
      const key = !c.countryName || c.countryName === 'World' ? INTERNATIONAL : c.countryName;
      const g = map.get(key) ?? { flag: c.countryFlagUrl ?? null, comps: [] };
      g.comps.push(c);
      map.set(key, g);
    }
    for (const g of map.values()) g.comps.sort((a, b) => Number(Boolean(b.top)) - Number(Boolean(a.top)) || b.eventCount - a.eventCount || a.name.localeCompare(b.name));
    return [...map.entries()].sort(([a], [b]) => (a === INTERNATIONAL ? -1 : b === INTERNATIONAL ? 1 : a.localeCompare(b)));
  }, [list]);

  const toggle = (ids: number[], on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  const matchesPicked = competitions.filter((c) => picked.has(c.id)).reduce((n, c) => n + c.eventCount, 0);

  return (
    <div className="space-y-3">
      <label className="mx-4 flex items-center gap-2 rounded-xl bg-white px-3 py-2.5 ring-1 ring-line focus-within:ring-2 focus-within:ring-brand-500 lg:mx-0">
        <Search className="size-4 shrink-0 text-muted" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={groupByCountry ? 'Search countries or leagues' : 'Search leagues or countries'}
          aria-label={groupByCountry ? 'Search countries and leagues' : 'Search leagues'}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
        />
        {q && (
          <button type="button" onClick={() => setQ('')} aria-label="Clear search" className="text-muted hover:text-ink">
            <X className="size-4" aria-hidden />
          </button>
        )}
      </label>

      {list.length === 0 ? (
        <p className="mx-4 rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line lg:mx-0">Nothing matches “{q}”.</p>
      ) : !groupByCountry ? (
        <ul className="divide-y divide-line overflow-hidden border-y border-line bg-white lg:rounded-2xl lg:border">
          {list.map((c) => (
            <LeagueRow key={c.id} c={c} picked={picked.has(c.id)} toggle={() => toggle([c.id], !picked.has(c.id))} showCountry />
          ))}
        </ul>
      ) : (
        <div className="overflow-hidden border-y border-line bg-white lg:rounded-2xl lg:border">
          {groups.map(([country, g]) => {
            const ids = g.comps.map((c) => c.id);
            const n = ids.filter((id) => picked.has(id)).length;
            // A search opens every group it found something in.
            const open = Boolean(query) || !closed.has(country);
            const total = g.comps.reduce((s, c) => s + c.eventCount, 0);
            return (
              <section key={country} aria-label={country} className="border-b border-line last:border-b-0">
                <div className="flex items-center gap-3 bg-surface px-4 py-2.5">
                  <Tick checked={n === ids.length} mixed={n > 0 && n < ids.length} onChange={() => toggle(ids, n < ids.length)} label={`Pick every ${country} league`} />
                  <button
                    type="button"
                    onClick={() => setClosed((c) => { const next = new Set(c); open ? next.add(country) : next.delete(country); return next; })}
                    aria-expanded={open}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    {country === INTERNATIONAL ? (
                      <Globe2 className="size-6 shrink-0 text-brand-600" aria-hidden />
                    ) : g.flag ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={g.flag} alt="" width={26} height={18} loading="lazy" className="h-[18px] w-[26px] shrink-0 rounded-sm object-cover ring-1 ring-line" />
                    ) : (
                      <span className="h-[18px] w-[26px] shrink-0 rounded-sm bg-line" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 truncate text-[15px] font-bold uppercase tracking-wide">{country}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-muted">({total})</span>
                    <ChevronDown className={`size-5 shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
                  </button>
                </div>
                {open && (
                  <ul className="divide-y divide-line">
                    {g.comps.map((c) => (
                      <LeagueRow key={c.id} c={c} picked={picked.has(c.id)} toggle={() => toggle([c.id], !picked.has(c.id))} />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {picked.size > 0 && (
        // Above the phone's bottom bar; at the bottom of the screen on desktop.
        <div className="sticky bottom-24 z-30 mx-4 flex items-center gap-2 rounded-2xl bg-[#0f1729] p-2 pl-4 text-white shadow-xl ring-1 ring-white/10 lg:bottom-4 lg:mx-0" role="region" aria-label="Picked leagues">
          <span className="min-w-0 flex-1 text-sm">
            <span className="font-bold">{picked.size}</span> league{picked.size === 1 ? '' : 's'} · {matchesPicked} match{matchesPicked === 1 ? '' : 'es'}
          </span>
          <button type="button" onClick={() => setPicked(new Set())} className="rounded-lg px-3 py-2 text-sm font-semibold text-white/80 hover:bg-white/10">
            Clear
          </button>
          <Link href={`/leagues?ids=${[...picked].slice(0, 50).join(',')}`} className="rounded-xl bg-go-600 px-4 py-2 text-sm font-bold text-white hover:bg-go-700">
            Show matches
          </Link>
        </div>
      )}
    </div>
  );
}

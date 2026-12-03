'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Search, Star, X } from 'lucide-react';
import type { Competition } from '@betpro/shared';

function Rows({ competitions }: { competitions: Competition[] }) {
  return (
    <ul className="divide-y divide-line overflow-hidden border-y border-line bg-white lg:rounded-2xl lg:border">
      {competitions.map((c) => (
        <li key={c.id}>
          <Link href={`/sports/${c.sportSlug}?competition=${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
            {c.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.logoUrl} alt="" width={24} height={24} loading="lazy" className="size-6 shrink-0 object-contain" />
            ) : (
              <span className="size-6 shrink-0" aria-hidden />
            )}
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1 truncate font-semibold">
                {c.top && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-400" aria-label="Top league" />}
                {c.name}
              </p>
              {c.countryName && <p className="truncate text-sm text-muted">{c.countryName}</p>}
            </div>
            <span className="text-sm text-muted">{c.eventCount}</span>
            <ChevronRight className="size-4 text-muted" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Leagues (or leagues by country) with a search box. */
export function CompetitionList({ competitions, groupByCountry = false }: { competitions: Competition[]; groupByCountry?: boolean }) {
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const list = query ? competitions.filter((c) => c.name.toLowerCase().includes(query) || (c.countryName ?? 'international').toLowerCase().includes(query)) : competitions;

  const groups = new Map<string, { flag: string | null; comps: Competition[] }>();
  if (groupByCountry) {
    for (const c of [...list].sort((a, b) => (a.countryName ?? '~').localeCompare(b.countryName ?? '~') || a.name.localeCompare(b.name))) {
      const key = c.countryName ?? 'International';
      const g = groups.get(key) ?? { flag: c.countryFlagUrl ?? null, comps: [] };
      g.comps.push(c);
      groups.set(key, g);
    }
  }

  return (
    <div className="space-y-3">
      <label className="mx-4 flex items-center gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-line focus-within:ring-2 focus-within:ring-brand-500 lg:mx-0">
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
        <Rows competitions={list} />
      ) : (
        <div className="space-y-4">
          {[...groups.entries()].map(([country, g]) => (
            <section key={country}>
              <h3 className="flex items-center gap-2 px-4 pb-2 text-sm font-bold uppercase tracking-wide text-muted lg:px-0">
                {g.flag && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={g.flag} alt="" width={20} height={14} loading="lazy" className="h-3.5 w-5 rounded-sm object-cover" />
                )}
                {country}
              </h3>
              <Rows competitions={g.comps} />
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { Competition } from '@betpro/shared';

export function CompetitionList({ competitions, groupByCountry = false }: { competitions: Competition[]; groupByCountry?: boolean }) {
  if (!groupByCountry) {
    return (
      <ul className="divide-y divide-line overflow-hidden border-y border-line bg-white lg:rounded-2xl lg:border">
        {competitions.map((c) => (
          <li key={c.id}>
            <Link href={`/sports/${c.sportSlug}?competition=${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{c.name}</p>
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

  const groups = new Map<string, Competition[]>();
  for (const c of competitions) {
    const key = c.countryName ?? 'International';
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return (
    <div className="space-y-4">
      {[...groups.entries()].map(([country, comps]) => (
        <section key={country}>
          <h3 className="px-4 pb-2 text-sm font-bold uppercase tracking-wide text-muted lg:px-0">{country}</h3>
          <CompetitionList competitions={comps} />
        </section>
      ))}
    </div>
  );
}

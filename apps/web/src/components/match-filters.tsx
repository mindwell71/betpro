'use client';

import { useRouter } from 'next/navigation';
import { ArrowUpDown, CalendarDays, ChevronDown } from 'lucide-react';
import type { Sport } from '@betpro/shared';
import { sportEmoji, type MatchSort } from '@/lib/sports';

interface Props {
  sports: Sport[];
  /** Home tab to keep in the address; leave out on pages of their own (e.g. /upcoming). */
  tab?: string;
  basePath?: string;
  sport?: string;
  day?: number;
  sort: MatchSort;
  days: { value: number; label: string }[];
  showDay: boolean;
  /** Quick market chosen (kept when another filter changes). */
  market?: string;
  showSort: boolean;
}

function Picker({ label, icon, value, onChange, children }: { label: string; icon: React.ReactNode; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="relative flex min-w-0 items-center">
      <span className="sr-only">{label}</span>
      <span className="pointer-events-none absolute left-2 grid size-5 place-items-center text-base" aria-hidden>
        {icon}
      </span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 lg:h-12 w-full min-w-0 cursor-pointer appearance-none truncate rounded-xl border border-line bg-white pl-8 pr-6 text-[13px] sm:text-sm font-semibold text-ink shadow-sm outline-none transition hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1.5 size-4 text-muted" aria-hidden />
    </label>
  );
}

/** Sport, day and order of the match list. Each choice updates the address, so the list is shareable and survives reloads. */
export function MatchFilters({ sports, tab, basePath = '/', market, sport, day, sort, days, showDay, showSort }: Props) {
  const router = useRouter();
  const go = (change: Record<string, string | undefined>) => {
    const sp = new URLSearchParams(tab ? { tab } : {});
    const next = { sport, day: day === undefined ? undefined : String(day), sort: sort === 'time' ? undefined : sort, market: market && market !== '1x2' ? market : undefined, ...change };
    for (const [k, v] of Object.entries(next)) if (v) sp.set(k, v);
    const q = sp.toString();
    router.push(q ? `${basePath}?${q}` : basePath, { scroll: false });
  };
  const current = sports.find((s) => s.slug === sport);
  const cols = 1 + (showDay ? 1 : 0) + (showSort ? 1 : 0);

  return (
    <div className={`grid gap-2 px-4 lg:px-0 ${cols === 3 ? 'grid-cols-[1.35fr_1fr_1fr]' : cols === 2 ? 'grid-cols-2' : 'grid-cols-1'}`} role="group" aria-label="Filter matches">
      <Picker label="Sport" icon={current ? sportEmoji(current.icon) : '🏆'} value={sport ?? ''} onChange={(v) => go({ sport: v || undefined })}>
        <option value="">All sports</option>
        {sports.map((s) => (
          <option key={s.slug} value={s.slug}>
            {s.name}
          </option>
        ))}
      </Picker>
      {showDay && (
        <Picker label="Day" icon={<CalendarDays className="size-4 text-brand-600" />} value={day === undefined ? '' : String(day)} onChange={(v) => go({ day: v || undefined })}>
          <option value="">All days</option>
          {days.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </Picker>
      )}
      {showSort && (
        <Picker label="Sort by" icon={<ArrowUpDown className="size-4 text-brand-600" />} value={sort} onChange={(v) => go({ sort: v === 'league' ? 'league' : undefined })}>
          <option value="time">Time</option>
          <option value="league">League</option>
        </Picker>
      )}
    </div>
  );
}

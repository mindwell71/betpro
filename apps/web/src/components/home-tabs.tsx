import Link from 'next/link';
import { CalendarClock, Flame, Globe2, Trophy } from 'lucide-react';
import { HOME_TABS, type HomeTab } from '@/lib/sports';

const ICON: Record<Exclude<HomeTab, 'live'>, typeof Flame> = {
  top: Flame,
  leagues: Trophy,
  upcoming: CalendarClock,
  countries: Globe2,
};

/** Live / Top Events / Leagues / Upcoming / Countries as one segmented bar; the open tab is a raised blue tile. */
export function HomeTabs({ active, basePath = '/', keep = '' }: { active: HomeTab; basePath?: string; keep?: string }) {
  return (
    <nav className="px-4 lg:px-0" aria-label="Match filters">
      <div className="grid grid-cols-5 gap-1 rounded-2xl bg-surface p-1 ring-1 ring-line">
        {HOME_TABS.map((t) => {
          const isActive = t.key === active;
          const Icon = t.key === 'live' ? null : ICON[t.key];
          return (
            <Link
              key={t.key}
              href={`${basePath}?tab=${t.key}${keep ? `&${keep}` : ''}`}
              scroll={false}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-center text-[11px] font-bold leading-tight transition sm:flex-row sm:gap-1.5 sm:text-sm ${
                isActive
                  ? 'bg-gradient-to-b from-brand-500 to-brand-700 text-white shadow-md shadow-brand-600/30'
                  : 'text-ink/75 hover:bg-white hover:text-ink'
              }`}
            >
              {Icon ? (
                <Icon className={`size-4 shrink-0 ${isActive ? 'text-white' : 'text-brand-600'}`} aria-hidden />
              ) : (
                <span className="relative grid size-4 shrink-0 place-items-center" aria-hidden>
                  <span className={`absolute size-3 animate-ping rounded-full ${isActive ? 'bg-white/60' : 'bg-red-400/60'}`} />
                  <span className={`relative size-2 rounded-full ${isActive ? 'bg-white' : 'bg-red-500'}`} />
                </span>
              )}
              <span className="w-full truncate sm:w-auto">{t.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

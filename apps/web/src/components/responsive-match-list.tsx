'use client';

import { useEffect, useState } from 'react';
import type { MatchSummary } from '@betpro/shared';
import { MatchRow } from './match-card';
import { MatchTable } from './match-table';
import { DayHeading } from './kickoff-time';

/**
 * The match list, sent to the browser once as data and drawn for the screen it is on: compact rows on
 * phones, the full table on desktop. (Sending both layouts doubled every page and every refresh.)
 */
export function ResponsiveMatchList({ matches, initialDesktop }: { matches: MatchSummary[]; initialDesktop: boolean }) {
  const [desktop, setDesktop] = useState(initialDesktop);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return desktop ? (
    <MatchTable matches={matches} />
  ) : (
    <div className="space-y-1.5 px-2 py-1.5">
      {matches.map((m, i) => {
        const prev = matches[i - 1];
        const day = (x: MatchSummary) => `${x.competition.id}|${x.status === 'live' ? 'live' : new Date(x.startsAt).toDateString()}`;
        const labels = m.mainMarket?.selections.length === 3 ? ['1', 'X', '2'] : m.mainMarket?.selections.length === 2 ? ['1', '2'] : [];
        const heading = !prev || day(prev) !== day(m);
        return (
          <div key={m.id} className="space-y-1.5">
            {heading && (
              <div className="flex items-center gap-2 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[12px] font-bold" data-testid="day-heading">
                <span className="min-w-0 flex-1">
                  <span className="block truncate" data-testid="league-name">
                    {m.competition.countryName ? `${m.competition.countryName} · ` : ''}
                    {m.competition.name}
                  </span>
                  <span className="block text-[11px] font-semibold text-muted">
                    <DayHeading iso={m.startsAt} live={m.status === 'live'} />
                  </span>
                </span>
                <span className={`grid shrink-0 text-center ${labels.length === 3 ? 'w-[52%] grid-cols-3 sm:w-72' : 'w-[36%] grid-cols-2 sm:w-48'}`} aria-hidden>
                  {labels.map((l) => (
                    <span key={l}>{l}</span>
                  ))}
                </span>
              </div>
            )}
            <MatchRow match={m} />
          </div>
        );
      })}
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import type { MatchSummary } from '@betpro/shared';
import { MatchRow } from './match-card';
import { MatchTable } from './match-table';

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
    <div className="divide-y divide-line overflow-hidden border-y border-line">
      {matches.map((m) => (
        <MatchRow key={m.id} match={m} />
      ))}
    </div>
  );
}

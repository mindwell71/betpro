import type { MatchSummary } from '@betpro/shared';
import { TopMatchCard } from './match-card';

/** The "Top matches" row: top events side by side, swiped sideways (hidden when there are none). */
export function TopMatchesRow({ matches }: { matches: MatchSummary[] }) {
  if (matches.length === 0) return null;
  return (
    <section aria-labelledby="top-matches">
      <h2 id="top-matches" className="px-4 text-lg font-bold lg:px-0">Top matches</h2>
      <div className="no-scrollbar mt-2 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-1 lg:px-0">
        {matches.map((m) => (
          <TopMatchCard key={m.id} match={m} />
        ))}
      </div>
    </section>
  );
}

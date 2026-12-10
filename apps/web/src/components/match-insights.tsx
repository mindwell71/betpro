import Link from 'next/link';
import { BarChart3, History, Radar } from 'lucide-react';

/**
 * Two small buttons in front of the team names: head to head (earlier meetings and recent results)
 * and statistics (live stats and the league table), both on the match page.
 */
export function MatchInsights({ id, home, away, vertical = false, tracker = false }: { id: number; home: string; away: string; vertical?: boolean; tracker?: boolean }) {
  const btn = 'grid size-6 place-items-center rounded-lg lg:size-7 bg-surface text-brand-600 ring-1 ring-line transition hover:bg-brand-50 hover:text-brand-700';
  return (
    <span className={`flex shrink-0 gap-1 ${vertical ? 'flex-col' : ''}`}>
      {tracker && (
        <Link href={`/match/${id}#tracker`} className={`${btn} !bg-red-50 !text-red-600`} aria-label={`Live tracker: ${home} vs ${away}`} title="Live match tracker">
          <Radar className="size-3.5 lg:size-4" aria-hidden />
        </Link>
      )}
      <Link href={`/match/${id}#history`} className={btn} aria-label={`Head to head: ${home} vs ${away}`} title="Head to head and recent form">
        <History className="size-3.5 lg:size-4" aria-hidden />
      </Link>
      <Link href={`/match/${id}#stats`} className={btn} aria-label={`Statistics: ${home} vs ${away}`} title="Statistics and league table">
        <BarChart3 className="size-3.5 lg:size-4" aria-hidden />
      </Link>
    </span>
  );
}

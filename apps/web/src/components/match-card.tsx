import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { MatchSummary } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';
import { KickoffTime } from './kickoff-time';
import { OddsButton } from './odds-button';
import { TeamBadge } from './team-badge';

function toSlip(match: MatchSummary) {
  const eventName = `${match.home.name} vs ${match.away.name}`;
  const market = match.mainMarket!;
  return market.selections.map((s) => ({
    selectionId: s.id,
    eventId: match.id,
    eventName,
    marketName: market.name,
    label: s.label,
    selectionName: s.label === '1' ? match.home.name : s.label === '2' ? match.away.name : s.name,
    odds: s.odds,
  }));
}

function StatusLabel({ match }: { match: MatchSummary }) {
  if (match.status === 'live') {
    return (
      <span className="flex items-center gap-1.5 text-sm font-bold text-red-600">
        <span className="size-2 animate-pulse rounded-full bg-red-500" aria-hidden /> LIVE
      </span>
    );
  }
  return <KickoffTime iso={match.startsAt} className="text-sm font-semibold text-muted" />;
}

/** Large card used in the "Top matches" carousel. */
export function TopMatchCard({ match }: { match: MatchSummary }) {
  return (
    <article className="w-[86vw] max-w-[340px] shrink-0 snap-start rounded-3xl border border-line bg-white p-4 sm:w-[340px]">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden>{sportEmoji(match.sport.icon)}</span>
          {match.sport.name}
        </span>
        <StatusLabel match={match} />
      </div>
      <p className="mt-1 truncate text-xs text-muted">
        {match.competition.countryName ? `${match.competition.countryName} · ` : ''}
        {match.competition.name}
      </p>
      <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
        <div className="flex flex-col items-center gap-2">
          <TeamBadge name={match.home.name} logoUrl={match.home.logoUrl} />
          <span className="line-clamp-2 font-bold">{match.home.name}</span>
        </div>
        <span className="text-lg font-bold text-muted">
          {match.score ? `${match.score.home} : ${match.score.away}` : 'VS'}
        </span>
        <div className="flex flex-col items-center gap-2">
          <TeamBadge name={match.away.name} logoUrl={match.away.logoUrl} />
          <span className="line-clamp-2 font-bold">{match.away.name}</span>
        </div>
      </div>
      {match.mainMarket ? (
        <div className="mt-4 grid grid-cols-3 gap-2">
          {toSlip(match).map((s) => (
            <OddsButton key={s.selectionId} selection={s} />
          ))}
        </div>
      ) : (
        <p className="mt-4 rounded-xl bg-surface py-4 text-center text-sm text-muted">Odds not yet available</p>
      )}
      {match.extraMarkets > 0 && (
        <Link href={`/sports/${match.sport.slug}`} className="mt-3 flex items-center justify-center gap-1 text-sm font-semibold text-navy-800 hover:text-brand-600">
          +{match.extraMarkets} more markets <ChevronRight className="size-4" aria-hidden />
        </Link>
      )}
    </article>
  );
}

/** Compact row used in match lists. */
export function MatchRow({ match }: { match: MatchSummary }) {
  return (
    <article className="bg-white px-4 py-3">
      <div className="flex items-center justify-between gap-2 text-xs text-muted">
        <span className="truncate">
          <span aria-hidden>{sportEmoji(match.sport.icon)}</span> {match.competition.countryName ? `${match.competition.countryName} · ` : ''}
          {match.competition.name}
        </span>
        <StatusLabel match={match} />
      </div>
      <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex items-center justify-between gap-2 font-semibold">
            <span className="truncate">{match.home.name}</span>
            {match.score && <span className="font-bold tabular-nums">{match.score.home}</span>}
          </p>
          <p className="flex items-center justify-between gap-2 font-semibold">
            <span className="truncate">{match.away.name}</span>
            {match.score && <span className="font-bold tabular-nums">{match.score.away}</span>}
          </p>
        </div>
        {match.mainMarket ? (
          <div className="grid grid-cols-3 gap-2 sm:w-72">
            {toSlip(match).map((s) => (
              <OddsButton key={s.selectionId} selection={s} compact />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted sm:w-72 sm:text-center">Odds not yet available</p>
        )}
      </div>
    </article>
  );
}

export function MatchList({ matches }: { matches: MatchSummary[] }) {
  return (
    <div className="divide-y divide-line overflow-hidden border-y border-line lg:rounded-2xl lg:border">
      {matches.map((m) => (
        <MatchRow key={m.id} match={m} />
      ))}
    </div>
  );
}

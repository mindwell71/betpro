import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { pickName, withTeams, type Market, type MatchSummary } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';
import { KickoffTime } from './kickoff-time';
import { OddsButton } from './odds-button';
import { TeamBadge } from './team-badge';
import { CombinedButton } from './combined-builder';
import { MatchTable } from './match-table';
import { MatchInsights } from './match-insights';

/** Markets whose button label ("1", "Over", "Yes"…) is already clear. */
const SHORT_LABEL = /^(1x2|double_chance|btts|over_under_\d+_5|1h_1x2|2h_1x2|1h_double_chance|dnb|win_both_halves)$/;
/** "Home −1.5" → "1 −1.5", "Draw / Away" → "X / 2". */
const shortName = (name: string) => name.replace(/\bHome\b/g, '1').replace(/\bAway\b/g, '2').replace(/\bDraw\b/g, 'X');

/** Bet-slip entries for a market, with each price's padlock state. */
export function toSlip(match: Pick<MatchSummary, 'id' | 'home' | 'away' | 'startsAt'>, market: Market) {
  const eventName = `${match.home.name} vs ${match.away.name}`;
  return market.selections.map((s) => ({
    selection: {
      selectionId: s.id,
      eventId: match.id,
      eventName,
      marketName: withTeams(market.name, match.home.name, match.away.name),
      marketKey: market.key,
      startsAt: match.startsAt,
      label: s.label,
      ...(SHORT_LABEL.test(market.key) ? {} : { display: shortName(s.name) }),
      selectionName: pickName(market.key, s.label, s.name, match.home.name, match.away.name),
      odds: s.odds,
    },
    locked: Boolean(s.locked),
  }));
}

function StatusLabel({ match, small = false }: { match: MatchSummary; small?: boolean }) {
  const text = small ? 'text-xs' : 'text-sm';
  if (match.status === 'live') {
    return (
      <span className={`flex shrink-0 items-center gap-1.5 font-bold text-red-600 ${text}`}>
        <span className="size-2 animate-pulse rounded-full bg-red-500" aria-hidden /> LIVE{match.minute ? ` ${match.minute}'` : ''}
      </span>
    );
  }
  return <KickoffTime iso={match.startsAt} className={`shrink-0 font-semibold text-muted ${text}`} />;
}

/** Compact card used in the "Top matches" carousel — kept short so it takes little screen height. */
export function TopMatchCard({ match }: { match: MatchSummary }) {
  return (
    <article className="w-[78vw] max-w-[290px] shrink-0 snap-start rounded-2xl border border-line bg-white px-3 py-2.5 sm:w-[290px] lg:w-[340px] lg:max-w-none lg:px-4 lg:py-3.5 2xl:w-[360px]">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-1 text-muted">
          <span aria-hidden>{sportEmoji(match.sport.icon)}</span>
          <span className="truncate">{match.competition.name}</span>
        </span>
        <StatusLabel match={match} small />
      </div>
      {/* Desktop: badges centred above the names. */}
      <Link href={`/match/${match.id}`} aria-label={`${match.home.name} vs ${match.away.name}: all markets`} className="mt-3 hidden grid-cols-[1fr_auto_1fr] items-start gap-2 lg:grid">
        <span className="flex min-w-0 flex-col items-center gap-1.5 text-center">
          <TeamBadge name={match.home.name} logoUrl={match.home.logoUrl} size={44} />
          <span className="line-clamp-2 text-[15px] font-bold leading-tight">{match.home.name}</span>
        </span>
        <span className="pt-3 text-sm font-black text-muted">{match.score ? `${match.score.home} : ${match.score.away}` : 'VS'}</span>
        <span className="flex min-w-0 flex-col items-center gap-1.5 text-center">
          <TeamBadge name={match.away.name} logoUrl={match.away.logoUrl} size={44} />
          <span className="line-clamp-2 text-[15px] font-bold leading-tight">{match.away.name}</span>
        </span>
      </Link>
      <Link href={`/match/${match.id}`} aria-label={`${match.home.name} vs ${match.away.name}: all markets`} className="mt-1.5 grid lg:hidden grid-cols-[1fr_auto_1fr] items-center gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <TeamBadge name={match.home.name} logoUrl={match.home.logoUrl} size={26} />
          <span className="truncate text-sm font-bold">{match.home.name}</span>
        </div>
        <span className="text-xs font-bold text-muted">
          {match.score ? `${match.score.home}:${match.score.away}` : 'vs'}
        </span>
        <div className="flex min-w-0 items-center justify-end gap-1.5">
          <span className="truncate text-right text-sm font-bold">{match.away.name}</span>
          <TeamBadge name={match.away.name} logoUrl={match.away.logoUrl} size={26} />
        </div>
      </Link>
      {match.mainMarket ? (
        <div className="mt-1.5 grid grid-cols-3 gap-1.5 lg:mt-3 lg:gap-2">
          {toSlip(match, match.mainMarket).map((s) => (
            <OddsButton key={s.selection.selectionId} selection={s.selection} locked={s.locked} size="xs" />
          ))}
        </div>
      ) : (
        <p className="mt-2 rounded-lg bg-surface py-2 text-center text-xs text-muted">{match.status === 'live' ? 'Odds suspended' : 'Odds not yet available'}</p>
      )}
      {match.extraMarkets > 0 && (
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <Link href={`/match/${match.id}`} className="flex items-center gap-0.5 text-xs font-semibold text-navy-800 hover:text-brand-600">
            +{match.extraMarkets} more markets <ChevronRight className="size-3.5" aria-hidden />
          </Link>
          {match.status === 'scheduled' && <CombinedButton matchId={match.id} home={match.home.name} away={match.away.name} startsAt={match.startsAt} />}
        </div>
      )}
    </article>
  );
}

/** Compact row used in match lists: teams on the left, odds on the same line to the right. */
export function MatchRow({ match }: { match: MatchSummary }) {
  return (
    <article className="bg-white px-4 py-2 lg:px-5 lg:py-3">
      <div className="flex items-center justify-between gap-2 text-xs text-muted lg:text-[13px]">
        <span className="truncate">
          <span aria-hidden>{sportEmoji(match.sport.icon)}</span> {match.competition.countryName ? `${match.competition.countryName} · ` : ''}
          {match.competition.name}
        </span>
        <StatusLabel match={match} small />
      </div>
      <div className="mt-1 flex items-center gap-2.5">
        <MatchInsights id={match.id} home={match.home.name} away={match.away.name} vertical />
        <Link href={`/match/${match.id}`} aria-label={`${match.home.name} vs ${match.away.name}: all markets`} className="min-w-0 flex-1 text-sm font-semibold leading-snug lg:text-base">
          <p className="flex items-center justify-between gap-2">
            <span className="truncate">{match.home.name}</span>
            {match.score && <span className="font-bold tabular-nums">{match.score.home}</span>}
          </p>
          <p className="flex items-center justify-between gap-2">
            <span className="truncate">{match.away.name}</span>
            {match.score && <span className="font-bold tabular-nums">{match.score.away}</span>}
          </p>
          {match.extraMarkets > 0 && <span className="text-[11px] font-semibold text-brand-600 lg:text-xs">+{match.extraMarkets} markets</span>}
        </Link>
        {match.mainMarket ? (
          <div className={`grid shrink-0 gap-1.5 ${match.mainMarket.selections.length === 3 ? 'w-[54%] grid-cols-3 sm:w-72 lg:w-80 2xl:w-96' : 'w-[38%] grid-cols-2 sm:w-48 lg:w-56 2xl:w-64'}`}>
            {toSlip(match, match.mainMarket).map((s) => (
              <OddsButton key={s.selection.selectionId} selection={s.selection} locked={s.locked} size="sm" />
            ))}
          </div>
        ) : (
          <p className="shrink-0 text-xs text-muted">{match.status === 'live' ? 'Odds suspended' : 'Odds soon'}</p>
        )}
      </div>
      {match.status === 'scheduled' && match.extraMarkets > 0 && match.mainMarket && (
        <div className="mt-1 flex justify-end">
          <CombinedButton matchId={match.id} home={match.home.name} away={match.away.name} startsAt={match.startsAt} />
        </div>
      )}
    </article>
  );
}

/** Phones: compact rows. Desktop: the full match table (sport and league headings, price columns). */
export function MatchList({ matches }: { matches: MatchSummary[] }) {
  return (
    <>
      <div className="divide-y divide-line overflow-hidden border-y border-line lg:hidden">
        {matches.map((m) => (
          <MatchRow key={m.id} match={m} />
        ))}
      </div>
      <div className="hidden lg:block">
        <MatchTable matches={matches} />
      </div>
    </>
  );
}

import Link from 'next/link';
import { BarChart3, ChevronRight, ChevronsRight, Radar } from 'lucide-react';
import type { Market, MatchSummary } from '@betpro/shared';
// Browser-safe part of the shared package (this file also runs in the browser).
import { pickName, withTeams } from '@betpro/shared/combined';
import { sportEmoji } from '@/lib/sports';
import { KickoffClock, KickoffTime } from './kickoff-time';
import { OddsButton } from './odds-button';
import { TeamBadge } from './team-badge';
import { teamHue } from '@/lib/sports';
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
        </div>
      )}
    </article>
  );
}

/** Phone match card: teams stacked with their badges, tall 1 / X / 2 price boxes beside them, then
 * the kick-off time, the "+N" more-markets chip and a Stats button underneath. */
export function MatchRow({ match }: { match: MatchSummary }) {
  const live = match.status === 'live';
  const three = match.mainMarket?.selections.length === 3;
  const team = (t: MatchSummary['home'], goals?: number) => (
    <p className="flex min-w-0 items-center gap-1.5">
      <TeamShirt name={t.name} />
      <span className="min-w-0 flex-1 truncate text-[13px] font-bold leading-tight lg:text-sm">{t.name}</span>
      {goals !== undefined && <span className="pr-1 text-[13px] font-black tabular-nums text-red-600">{goals}</span>}
    </p>
  );
  return (
    <article className="rounded-xl border border-line bg-white px-2.5 py-2 lg:px-3">
      <div className="flex items-stretch gap-1.5">
        <Link href={`/match/${match.id}`} aria-label={`${match.home.name} vs ${match.away.name}: all markets`} className="flex min-w-0 flex-1 flex-col justify-around gap-1 py-0.5">
          {team(match.home, match.score?.home)}
          {team(match.away, match.score?.away)}
        </Link>
        {match.mainMarket ? (
          <div className={`grid shrink-0 gap-1.5 ${three ? 'w-[52%] grid-cols-3 sm:w-72 lg:w-80' : 'w-[36%] grid-cols-2 sm:w-48 lg:w-56'}`}>
            {toSlip(match, match.mainMarket).map((s) => (
              <OddsButton key={s.selection.selectionId} selection={s.selection} locked={s.locked} size="tall" />
            ))}
          </div>
        ) : (
          <p className="grid w-[52%] shrink-0 place-items-center rounded-lg bg-surface text-xs text-muted sm:w-72">{live ? 'Odds suspended' : 'Odds soon'}</p>
        )}
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        {live ? (
          <span className="flex shrink-0 items-center gap-1 rounded-md border border-red-300 px-1.5 py-px text-[11px] font-bold text-red-600">
            <span className="size-1.5 animate-pulse rounded-full bg-red-500" aria-hidden /> LIVE{match.minute ? ` ${match.minute}'` : ''}
          </span>
        ) : (
          <TimeChip iso={match.startsAt} />
        )}
        {match.extraMarkets > 0 && (
          <Link
            href={`/match/${match.id}`}
            aria-label={`${match.extraMarkets} more markets`}
            className="flex shrink-0 items-center rounded-md border border-go-600 px-1.5 py-px text-[11px] font-bold text-go-700 hover:bg-go-50 dark:text-[#4ade80]"
          >
            {match.extraMarkets}
            <ChevronsRight className="size-3" aria-hidden />
          </Link>
        )}
        <span className="flex-1" />
        {live && match.sport.slug === 'football' && (
          <Link href={`/match/${match.id}#tracker`} aria-label={`Live tracker: ${match.home.name} vs ${match.away.name}`} className="flex shrink-0 items-center gap-1 rounded-md border border-red-300 px-2 py-px text-[11px] font-semibold text-red-600">
            <Radar className="size-3" aria-hidden /> Tracker
          </Link>
        )}
        <Link href={`/match/${match.id}#stats`} aria-label={`Statistics: ${match.home.name} vs ${match.away.name}`} className="flex shrink-0 items-center gap-1.5 rounded-md border border-line px-2 py-px text-[11px] font-semibold text-ink hover:bg-surface">
          Stats <BarChart3 className="size-3" strokeWidth={2.5} aria-hidden />
        </Link>
      </div>
    </article>
  );
}

/** A football shirt in the team's own colour (worked out from its name), like a kit icon. */
function TeamShirt({ name }: { name: string }) {
  const hue = teamHue(name);
  const main = `hsl(${hue} 70% 42%)`;
  const trim = `hsl(${(hue + 40) % 360} 75% 28%)`;
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" className="shrink-0" aria-hidden>
      <path d="M8 2.5 3 5l-1.5 5 3 1.3L6 10v11.5h12V10l1.5 1.3 3-1.3L21 5l-5-2.5c-.6 1.6-2.2 2.6-4 2.6S8.6 4.1 8 2.5Z" fill={main} stroke={trim} strokeWidth="1" strokeLinejoin="round" />
      <path d="M9 2.9c.7 1.2 1.7 1.8 3 1.8s2.3-.6 3-1.8" fill="none" stroke={trim} strokeWidth="1.2" />
      <path d="M11 9h2v10h-2z" fill={trim} opacity=".55" />
    </svg>
  );
}

/** Kick-off time only ("22:00"): the day is in the header above the cards. */
function TimeChip({ iso }: { iso: string }) {
  return <KickoffClock iso={iso} className="shrink-0 rounded-md border border-line px-1.5 py-px text-[11px] font-semibold tabular-nums text-ink" />;
}

import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import type { MatchSummary } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';
import { KickoffStack } from './kickoff-time';
import { OddsButton } from './odds-button';
import { TeamBadge } from './team-badge';
import { toSlip } from './match-card';
import { MatchInsights } from './match-insights';

const COLS = 'grid grid-cols-[7rem_auto_minmax(0,1fr)_auto_4.5rem] items-center gap-4';
const CELLS = 'grid w-[19.5rem] grid-cols-3 gap-2 2xl:w-[22rem]';

/** Column headings ("1 X 2", "Over Under"…) taken from the first match that has prices. */
function headings(list: MatchSummary[]): string[] {
  const m = list.find((x) => x.mainMarket)?.mainMarket;
  if (!m) return [];
  return toSlip(list[0]!, m).map((s) => s.selection.display ?? s.selection.label);
}

/** Groups in the order each first appears (live matches first, then by kick-off), one block per sport or league. */
function groupBy<T>(list: T[], key: (x: T) => string | number): T[][] {
  const groups = new Map<string | number, T[]>();
  for (const x of list) {
    const k = key(x);
    const g = groups.get(k);
    if (g) g.push(x);
    else groups.set(k, [x]);
  }
  return [...groups.values()];
}

function Row({ match }: { match: MatchSummary }) {
  const live = match.status === 'live';
  const cells = match.mainMarket ? toSlip(match, match.mainMarket) : [];
  return (
    <article className={`${COLS} px-5 py-3 transition-colors hover:bg-surface/60`}>
      <div>
        {live ? (
          <span className="flex items-center gap-1.5 text-[15px] font-bold text-red-600">
            <span className="size-2 animate-pulse rounded-full bg-red-500" aria-hidden /> LIVE{match.minute ? ` ${match.minute}'` : ''}
          </span>
        ) : (
          <KickoffStack iso={match.startsAt} />
        )}
        <span className="block text-[11px] text-muted">ID {match.id}</span>
      </div>
      <MatchInsights id={match.id} home={match.home.name} away={match.away.name} vertical tracker={match.status === 'live' && match.sport.slug === 'football'} />
      <Link href={`/match/${match.id}`} aria-label={`${match.home.name} vs ${match.away.name}: all markets`} className="min-w-0 space-y-1.5 text-[15px] font-semibold hover:text-brand-600">
        {([match.home, match.away] as const).map((t, i) => (
          <span key={i} className="flex items-center gap-2.5">
            <TeamBadge name={t.name} logoUrl={t.logoUrl} size={22} />
            <span className="truncate">{t.name}</span>
            {match.score && <span className="ml-auto pr-2 font-black tabular-nums">{i === 0 ? match.score.home : match.score.away}</span>}
          </span>
        ))}
      </Link>
      <div className={CELLS}>
        {cells.length === 0 ? (
          <p className="col-span-3 text-center text-sm text-muted">{live ? 'Odds suspended' : 'Odds soon'}</p>
        ) : (
          <>
            {cells.length === 2 && <span aria-hidden />}
            {cells.map((s) => (
              <OddsButton key={s.selection.selectionId} selection={s.selection} locked={s.locked} size="cell" />
            ))}
          </>
        )}
      </div>
      <Link href={`/match/${match.id}`} className="grid h-12 place-items-center rounded-xl text-sm font-bold text-brand-600 hover:bg-brand-50" aria-label={`${match.extraMarkets} more markets on ${match.home.name} vs ${match.away.name}`}>
        {match.extraMarkets > 0 ? `+${match.extraMarkets}` : '›'}
      </Link>
    </article>
  );
}

/** Desktop match list as a table: one header per sport, a folding block per league, then a row per match. */
export function MatchTable({ matches }: { matches: MatchSummary[] }) {
  return (
    <div className="space-y-4">
      {groupBy(matches, (m) => m.sport.slug).map((sport) => {
        const heads = headings(sport);
        return (
          <section key={sport[0]!.sport.slug} aria-label={`${sport[0]!.sport.name} matches`} className="overflow-hidden rounded-2xl border border-line bg-white">
            <div className={`${COLS} border-b border-line bg-surface/70 px-5 py-2.5`}>
              <span className="col-span-3 flex items-center gap-2 text-base font-black">
                <span aria-hidden>{sportEmoji(sport[0]!.sport.icon)}</span> {sport[0]!.sport.name}
                <span className="text-sm font-semibold text-muted">{sport.length}</span>
              </span>
              <span className={`${CELLS} text-center text-sm font-bold text-muted`}>
                {heads.length === 2 && <span />}
                {heads.map((h, i) => (
                  <span key={i} className="truncate">{h}</span>
                ))}
              </span>
              <span />
            </div>
            {groupBy(sport, (m) => m.competition.id).map((league) => (
              <details key={league[0]!.competition.id} open className="group border-b border-line last:border-b-0">
                <summary className="flex cursor-pointer list-none items-center gap-2 bg-surface/40 px-5 py-2.5 text-sm hover:bg-surface [&::-webkit-details-marker]:hidden">
                  <span className="text-muted">{league[0]!.competition.countryName ? `${league[0]!.competition.countryName} ·` : ''}</span>
                  <span className="font-bold">{league[0]!.competition.name}</span>
                  <span className="ml-auto rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-bold tabular-nums text-brand-600">{league.length}</span>
                  <ChevronDown className="size-4 text-muted transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <div className="divide-y divide-line">
                  {league.map((m) => (
                    <Row key={m.id} match={m} />
                  ))}
                </div>
              </details>
            ))}
          </section>
        );
      })}
    </div>
  );
}

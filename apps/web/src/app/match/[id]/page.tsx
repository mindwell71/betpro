import type { Metadata } from 'next';
import Link from 'next/link';
import { jsonLd, SITE_URL } from '@/lib/site';
import { notFound } from 'next/navigation';
import { ChevronLeft, Lock } from 'lucide-react';
import { getMatch } from '@/lib/api';
import { sportEmoji } from '@/lib/sports';
import { AutoRefresh } from '@/components/auto-refresh';
import { KickoffTime } from '@/components/kickoff-time';
import { OddsButton } from '@/components/odds-button';
import { TeamBadge } from '@/components/team-badge';
import { toSlip } from '@/components/match-card';
import { CombinedTables } from '@/components/combined-builder';
import { MarketBrowser } from '@/components/market-browser';
import { MatchTracker } from '@/components/match-tracker';
import { MatchInfo } from '@/components/match-info';
import { isStaffMarket, MARKET_GROUPS, marketGroup, marketSortKey, withTeams } from '@betpro/shared';

type MatchProps = { params: Promise<{ id: string }> };

const kickoffText = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }).format(new Date(iso));

/** Search titles like "Liverpool vs Arsenal Odds – Premier League". Finished or missing matches are not indexed. */
export async function generateMetadata({ params }: MatchProps): Promise<Metadata> {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) return { robots: { index: false } };
  const r = await getMatch(Number(id));
  if (!r.ok) return { title: 'Match', robots: { index: false } };
  const m = r.data;
  const name = `${m.home.name} vs ${m.away.name}`;
  const league = [m.competition.countryName, m.competition.name].filter(Boolean).join(' ');
  const main = m.markets.find((k) => k.key === '1x2');
  const odds = main ? main.selections.map((s) => `${s.label === '1' ? m.home.name : s.label === '2' ? m.away.name : 'Draw'} ${s.odds.toFixed(2)}`).join(', ') : '';
  const live = m.status === 'live';
  const title = live ? `${name} Live Betting – ${m.competition.name}` : `${name} Odds & Betting Tips – ${m.competition.name}`;
  const description = `${live ? 'Live now' : `Kick-off ${kickoffText(m.startsAt)}`}: bet on ${name} (${league}) at BetProStar.${odds ? ` Odds: ${odds}.` : ''} Live betting, COMBINED bets and cash out.`;
  const open = m.status === 'scheduled' || live;
  return {
    title,
    description,
    alternates: { canonical: `/match/${m.id}` },
    openGraph: { url: `/match/${m.id}`, title, description },
    robots: open ? undefined : { index: false, follow: true },
  };
}

export default async function MatchPage({ params }: MatchProps) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const r = await getMatch(Number(id));
  if (!r.ok) {
    if (r.notFound) notFound();
    return <p role="alert" className="m-4 rounded-2xl bg-red-50 p-4 text-sm text-red-700">{r.error}</p>;
  }
  const m = r.data;
  const live = m.status === 'live';
  // Structured data: lets search engines understand this is a sports event (teams, league, time).
  const event = {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: `${m.home.name} vs ${m.away.name}`,
    startDate: m.startsAt,
    sport: m.sport.name,
    eventStatus: m.status === 'postponed' ? 'https://schema.org/EventPostponed' : m.status === 'cancelled' ? 'https://schema.org/EventCancelled' : 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
    homeTeam: { '@type': 'SportsTeam', name: m.home.name },
    awayTeam: { '@type': 'SportsTeam', name: m.away.name },
    competitor: [{ '@type': 'SportsTeam', name: m.home.name }, { '@type': 'SportsTeam', name: m.away.name }],
    superEvent: { '@type': 'SportsEvent', name: m.competition.name },
    location: { '@type': 'VirtualLocation', url: `${SITE_URL}/match/${m.id}` },
    url: `${SITE_URL}/match/${m.id}`,
  };
  return (
    <div className="space-y-3 px-4 pt-3 lg:px-0 lg:pt-0">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(event) }} />
      {/* Live: refresh every few seconds so padlocks lift and decided markets disappear by themselves. */}
      {live && <AutoRefresh seconds={15} />}
      <Link href={live ? '/live' : '/'} className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink">
        <ChevronLeft className="size-4" aria-hidden /> Back
      </Link>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-line" aria-label="Match">
        <p className="flex items-center justify-between gap-2 text-xs text-muted">
          <span className="truncate">
            <span aria-hidden>{sportEmoji(m.sport.icon)}</span> {m.competition.countryName ? `${m.competition.countryName} · ` : ''}
            {m.competition.name}
          </span>
          {live ? (
            <span className="flex shrink-0 items-center gap-1.5 font-bold text-red-600">
              <span className="size-2 animate-pulse rounded-full bg-red-500" aria-hidden /> LIVE{m.minute ? ` ${m.minute}'` : ''}
            </span>
          ) : (
            <KickoffTime iso={m.startsAt} className="shrink-0 font-semibold" />
          )}
        </p>
        <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <TeamBadge name={m.home.name} logoUrl={m.home.logoUrl} size={44} />
            <h1 className="text-sm font-bold leading-tight">
              {m.home.name}
              <span className="sr-only"> vs {m.away.name} odds</span>
            </h1>
          </div>
          <span className="text-2xl font-black tabular-nums" aria-label={m.score ? `Score ${m.score.home} to ${m.score.away}` : 'versus'}>
            {m.score ? `${m.score.home} : ${m.score.away}` : 'vs'}
          </span>
          <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <TeamBadge name={m.away.name} logoUrl={m.away.logoUrl} size={44} />
            <p className="text-sm font-bold leading-tight">{m.away.name}</p>
          </div>
        </div>
        {m.info?.venue && <p className="mt-3 truncate text-center text-xs text-muted">Stadium: {m.info.venue}</p>}
      </section>

      {live && m.sport.slug === 'football' && (
        <MatchTracker info={m.info ?? { events: [], stats: [], table: null, teamIds: [], venue: null, headToHead: [], form: { home: [], away: [] } }} minute={m.minute} home={m.home.name} away={m.away.name} score={m.score} />
      )}

      {m.locked && (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
          <Lock className="size-4" aria-hidden /> Prices are locked for a moment. They unlock automatically.
        </p>
      )}

      {m.markets.length === 0 ? (
        <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">No markets are open for this match right now.</p>
      ) : (
        <MarketBrowser
          groups={MARKET_GROUPS}
          markets={[...m.markets]
            .sort((a, b) => (marketSortKey(a.key, a.name) < marketSortKey(b.key, b.name) ? -1 : marketSortKey(a.key, a.name) > marketSortKey(b.key, b.name) ? 1 : 0))
            .map((market) => ({ id: market.id, key: market.key, name: withTeams(market.name, m.home.name, m.away.name), group: marketGroup(market.key, market.name), staff: isStaffMarket(market.key), items: toSlip(m, market) }))}
          combined={m.combinedTables && m.combinedTables.length > 0 ? <CombinedTables matchId={m.id} eventName={`${m.home.name} vs ${m.away.name}`} startsAt={m.startsAt} tables={m.combinedTables} /> : undefined}
        />
      )}

      {m.info && <MatchInfo info={m.info} live={live} home={m.home.name} away={m.away.name} />}
    </div>
  );
}

import Link from 'next/link';
import { Search } from 'lucide-react';
import type { MatchSummary } from '@betpro/shared';
import { getCompetitions, getMatches, getSports, type ApiResult } from '@/lib/api';
import { dayOptions, parseHomeTab, parseMatchFilters, type HomeTab } from '@/lib/sports';
import { SportChips } from '@/components/sport-chips';
import { ownAviatorName } from '@/lib/own-aviator';
import { HeroBanner, type BannerPromotion } from '@/components/hero-banner';
import { apiCall, getPlayer } from '@/lib/auth';
import { TopMatchesRow } from '@/components/top-matches-row';
import { MatchList } from '@/components/match-list';
import { HomeTabs } from '@/components/home-tabs';
import { MatchFilters } from '@/components/match-filters';
import { MarketSwitch, parseListMarket } from '@/components/market-switch';
import { EmptyState } from '@/components/empty-state';
import { CompetitionList } from '@/components/competition-list';
import { AutoRefresh } from '@/components/auto-refresh';

export const dynamic = 'force-dynamic';

export const metadata = { alternates: { canonical: '/' }, openGraph: { url: '/' } };

const EMPTY_TEXT: Record<HomeTab, { title: string; text: string }> = {
  live: { title: 'No live matches right now', text: 'Live events appear here the moment they kick off.' },
  top: { title: 'No top matches yet', text: 'Our featured matches will show here once odds are published.' },
  upcoming: { title: 'No upcoming matches yet', text: 'Fixtures and odds appear here as soon as our sports data feed publishes them.' },
  leagues: { title: 'No leagues available', text: 'Leagues with open matches will be listed here.' },
  countries: { title: 'No countries available', text: 'Countries with open matches will be listed here.' },
};

function MatchesOrEmpty({ result, tab, filtered, seeAll }: { result: ApiResult<MatchSummary[]>; tab: HomeTab; filtered: boolean; seeAll?: string }) {
  if (!result.ok) return <EmptyState error title="Couldn't load matches" text="Please check your connection and try again in a moment." />;
  if (result.data.length === 0)
    return filtered ? <EmptyState title="No matches for this choice" text="Try another sport or day." /> : <EmptyState {...EMPTY_TEXT[tab]} />;
  return (
    <>
      <MatchList matches={result.data} />
      {seeAll && (
        <div className="flex justify-center px-4 pb-2 lg:px-0">
          <Link href={seeAll} className="rounded-xl bg-brand-600 px-5 py-3 text-sm font-bold text-white shadow-md shadow-brand-600/30 hover:bg-brand-700">
            See all upcoming matches →
          </Link>
        </div>
      )}
    </>
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const tab = parseHomeTab(query.tab);
  const market = parseListMarket(Array.isArray(query.market) ? query.market[0] : query.market);

  // The tab's matches load at the same time as everything else (not after): the sport in the
  // address is trusted for now and checked against the sports list below.
  const tabMatches = (f: ReturnType<typeof parseMatchFilters>) => {
    const day = tab === 'live' ? undefined : f.day;
    const m = market === '1x2' ? undefined : market;
    const filtered = Boolean(f.sport || day !== undefined || f.sort === 'league' || market !== '1x2');
    if (tab === 'live') return getMatches({ status: 'live', sport: f.sport, sort: f.sort, market: m, limit: 100 });
    if (tab === 'top') return filtered ? getMatches({ featured: true, sport: f.sport, day, sort: f.sort, market: m, limit: 50 }) : null;
    if (tab === 'upcoming') return getMatches({ status: 'upcoming', sport: f.sport, day, sort: f.sort, market: m, limit: day === undefined ? 50 : 100 });
    return null;
  };
  const rawSport = Array.isArray(query.sport) ? query.sport[0] : query.sport;
  const early = parseMatchFilters(query, rawSport && /^[a-z0-9-]{1,40}$/.test(rawSport) ? [rawSport] : []);
  const earlyMatches = tabMatches(early);

  const [sports, featured, promos, player] = await Promise.all([
    getSports(),
    getMatches({ featured: true, limit: 20 }),
    // Active promotions become live banners automatically.
    apiCall<{ data: BannerPromotion[] }>('/promotions'),
    getPlayer(),
  ]);
  const featuredMatches = featured.ok ? featured.data : [];
  const sportList = sports.ok ? sports.data : [];
  const filters = parseMatchFilters(query, sportList.map((s) => s.slug));
  const isList = tab === 'live' || tab === 'top' || tab === 'upcoming';
  // Keep the chosen filters when switching tabs.
  const keep = new URLSearchParams(
    Object.entries({ sport: filters.sport, day: filters.day?.toString(), sort: filters.sort === 'league' ? 'league' : undefined }).filter((e): e is [string, string] => Boolean(e[1])),
  ).toString();

  let tabContent: React.ReactNode;
  if (tab === 'leagues' || tab === 'countries') {
    const comps = await getCompetitions(filters.sport);
    tabContent = !comps.ok ? (
      <EmptyState error title="Couldn't load leagues" text="Please try again in a moment." />
    ) : comps.data.length === 0 ? (
      <EmptyState {...EMPTY_TEXT[tab]} />
    ) : (
      <CompetitionList competitions={comps.data} groupByCountry={tab === 'countries'} />
    );
  } else {
    const { sport } = filters;
    const day = tab === 'live' ? undefined : filters.day;
    // An unknown sport in the address is ignored (as before): load again without it.
    const result = (filters.sport === early.sport ? await earlyMatches : await tabMatches(filters)) ?? featured;
    // Upcoming shows the first 50 here; the Upcoming page has the whole week with "Show more".
    const seeAll = tab === 'upcoming' && result.ok && result.data.length >= 50 ? `/upcoming${keep ? `?${keep}` : ''}` : undefined;
    tabContent = <MatchesOrEmpty result={result} tab={tab} filtered={Boolean(sport || day !== undefined)} seeAll={seeAll} />;
  }

  const ownAviator = await ownAviatorName();
  return (
    <div className="space-y-4">
      {/* Live tab: scores and odds update every few seconds; elsewhere prices refresh each minute. */}
      <AutoRefresh seconds={tab === 'live' ? 10 : 180} />
      {/* The page's main heading, for search engines and screen readers. */}
      <h1 className="sr-only">BetProStar: online sports betting with live odds on football, basketball, tennis and more</h1>
      <SportChips sports={sportList} ownAviator={ownAviator} />
      {/* Phones: search any match (desktop has the search box in the top bar). */}
      <form action="/search" role="search" className="mx-4 flex items-center gap-2 rounded-xl bg-white px-3.5 py-2.5 ring-1 ring-line focus-within:ring-2 focus-within:ring-brand-500 lg:hidden">
        <Search className="size-5 shrink-0 text-muted" aria-hidden />
        <input type="search" name="q" minLength={2} maxLength={60} required placeholder="Search any team, league or country" aria-label="Search matches" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted" />
      </form>
      <HeroBanner promotions={promos.ok ? promos.data.data.slice(0, 6) : []} signedIn={Boolean(player)} />

      <TopMatchesRow matches={featuredMatches} />

      <section aria-label="Matches" className="space-y-2.5">
        <HomeTabs active={tab} keep={keep} />
        <MatchFilters
          sports={sportList}
          tab={tab}
          sport={filters.sport}
          day={filters.day}
          sort={filters.sort}
          days={dayOptions()}
          showDay={tab === 'top' || tab === 'upcoming'}
          showSort={isList}
          market={market}
        />
        {isList && (
          <MarketSwitch
            active={market}
            href={(mk) => {
              const sp = new URLSearchParams(keep);
              sp.set('tab', tab);
              if (mk === '1x2') sp.delete('market');
              else sp.set('market', mk);
              return `/?${sp.toString()}`;
            }}
          />
        )}
        {tabContent}
      </section>
    </div>
  );
}

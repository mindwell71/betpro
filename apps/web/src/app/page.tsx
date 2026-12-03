import type { MatchSummary } from '@betpro/shared';
import { getCompetitions, getMatches, getSports, type ApiResult } from '@/lib/api';
import { parseHomeTab, type HomeTab } from '@/lib/sports';
import { SportChips } from '@/components/sport-chips';
import { HeroBanner, type BannerPromotion } from '@/components/hero-banner';
import { apiCall, getPlayer } from '@/lib/auth';
import { TopMatchCard, MatchList } from '@/components/match-card';
import { HomeTabs } from '@/components/home-tabs';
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

function MatchesOrEmpty({ result, tab }: { result: ApiResult<MatchSummary[]>; tab: HomeTab }) {
  if (!result.ok) return <EmptyState error title="Couldn't load matches" text="Please check your connection and try again in a moment." />;
  if (result.data.length === 0) return <EmptyState {...EMPTY_TEXT[tab]} />;
  return <MatchList matches={result.data} />;
}

export default async function HomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const tab = parseHomeTab((await searchParams).tab);

  const [sports, featured, promos, player] = await Promise.all([
    getSports(),
    getMatches({ featured: true, limit: 20 }),
    // Active promotions become live banners automatically.
    apiCall<{ data: BannerPromotion[] }>('/promotions'),
    getPlayer(),
  ]);
  const featuredMatches = featured.ok ? featured.data : [];

  let tabContent: React.ReactNode;
  if (tab === 'leagues' || tab === 'countries') {
    const comps = await getCompetitions();
    tabContent = !comps.ok ? (
      <EmptyState error title="Couldn't load leagues" text="Please try again in a moment." />
    ) : comps.data.length === 0 ? (
      <EmptyState {...EMPTY_TEXT[tab]} />
    ) : (
      <CompetitionList competitions={comps.data} groupByCountry={tab === 'countries'} />
    );
  } else {
    const result =
      tab === 'live'
        ? await getMatches({ status: 'live' })
        : tab === 'top'
          ? featured
          : await getMatches({ status: 'upcoming' });
    tabContent = <MatchesOrEmpty result={result} tab={tab} />;
  }

  return (
    <div className="space-y-4">
      {/* Live tab: scores and odds update every few seconds; elsewhere prices refresh each minute. */}
      <AutoRefresh seconds={tab === 'live' ? 8 : 60} />
      {/* The page's main heading, for search engines and screen readers. */}
      <h1 className="sr-only">BetProStar: online sports betting with live odds on football, basketball, tennis and more</h1>
      <SportChips sports={sports.ok ? sports.data : []} />
      <HeroBanner promotions={promos.ok ? promos.data.data.slice(0, 6) : []} signedIn={Boolean(player)} />

      {featuredMatches.length > 0 && (
        <section aria-labelledby="top-matches">
          <h2 id="top-matches" className="px-4 text-lg font-bold lg:px-0">Top matches</h2>
          <div className="no-scrollbar mt-2 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-1 lg:px-0">
            {featuredMatches.map((m) => (
              <TopMatchCard key={m.id} match={m} />
            ))}
          </div>
        </section>
      )}

      <section aria-label="Matches" className="space-y-2.5">
        <HomeTabs active={tab} />
        {tabContent}
      </section>
    </div>
  );
}

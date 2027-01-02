import { getMatches, getSports } from '@/lib/api';
import { SportChips } from '@/components/sport-chips';
import { ownAviatorName } from '@/lib/own-aviator';
import { MatchList } from '@/components/match-list';
import { EmptyState } from '@/components/empty-state';
import { AutoRefresh } from '@/components/auto-refresh';
import { HeroBanner } from '@/components/hero-banner';
import { getPlayer } from '@/lib/auth';
import { TopMatchesRow } from '@/components/top-matches-row';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Live Betting – In-Play Odds & Live Scores', description: 'Bet live on football and more while the match is on, with in-play odds that update every few seconds, live scores and cash out at BetProStar.', alternates: { canonical: '/live' }, openGraph: { url: '/live', title: 'Live Betting – In-Play Odds & Live Scores', description: 'Bet live on football and more while the match is on, with in-play odds that update every few seconds, live scores and cash out at BetProStar.' } };

export default async function LivePage() {
  const [sports, live, player, featured] = await Promise.all([getSports(), getMatches({ status: 'live', limit: 100 }), getPlayer(), getMatches({ featured: true, limit: 20 })]);
  return (
    <div className="space-y-4">
      <AutoRefresh seconds={10} />
      <SportChips sports={sports.ok ? sports.data : []} active="live" ownAviator={await ownAviatorName()} />
      <HeroBanner page="live" signedIn={Boolean(player)} />
      <TopMatchesRow matches={featured.ok ? featured.data : []} />
      <h1 className="flex items-center gap-2 px-4 text-2xl font-bold lg:px-0">
        <span className="size-3 animate-pulse rounded-full bg-red-500" aria-hidden /> Live now
      </h1>
      {!live.ok ? (
        <EmptyState error title="Couldn't load live matches" text="Please try again in a moment." />
      ) : live.data.length === 0 ? (
        <EmptyState title="No live matches right now" text="Live events appear here the moment they kick off." />
      ) : (
        <MatchList matches={live.data} />
      )}
    </div>
  );
}

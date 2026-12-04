import { CalendarClock } from 'lucide-react';
import { getMatches, getSports } from '@/lib/api';
import { dayOptions, parseMatchFilters } from '@/lib/sports';
import { MatchList } from '@/components/match-card';
import { MatchFilters } from '@/components/match-filters';
import { EmptyState } from '@/components/empty-state';
import { AutoRefresh } from '@/components/auto-refresh';

export const dynamic = 'force-dynamic';
const text = 'Every upcoming match for the next 7 days with pre-match odds on football, basketball, tennis and more. Pick a sport and a day at BetProStar.';
export const metadata = { title: 'Upcoming Matches – Pre-Match Odds for the Next 7 Days', description: text, alternates: { canonical: '/upcoming' }, openGraph: { url: '/upcoming', title: 'Upcoming Matches – Pre-Match Odds', description: text } };

export default async function UpcomingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sports = await getSports();
  const sportList = sports.ok ? sports.data : [];
  const f = parseMatchFilters(await searchParams, sportList.map((s) => s.slug));
  const matches = await getMatches({ status: 'upcoming', sport: f.sport, day: f.day, sort: f.sort, limit: 100 });
  const filtered = Boolean(f.sport || f.day !== undefined);
  return (
    <div className="space-y-3">
      <AutoRefresh seconds={60} />
      <h1 className="flex items-center gap-2 px-4 pt-2 text-2xl font-bold lg:px-0">
        <CalendarClock className="size-6 text-brand-600" aria-hidden /> Upcoming matches
      </h1>
      <section aria-label="Upcoming matches" className="space-y-2.5">
        <MatchFilters sports={sportList} basePath="/upcoming" sport={f.sport} day={f.day} sort={f.sort} days={dayOptions()} showDay showSort />
        {!matches.ok ? (
          <EmptyState error title="Couldn't load matches" text="Please check your connection and try again in a moment." />
        ) : matches.data.length === 0 ? (
          filtered ? <EmptyState title="No matches for this choice" text="Try another sport or day." /> : <EmptyState title="No upcoming matches yet" text="Fixtures and odds appear here as soon as our sports data feed publishes them." />
        ) : (
          <MatchList matches={matches.data} />
        )}
      </section>
    </div>
  );
}

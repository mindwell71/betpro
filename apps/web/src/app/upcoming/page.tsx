import Link from 'next/link';
import { CalendarClock, ChevronDown } from 'lucide-react';
import { getMatches, getSports } from '@/lib/api';
import { dayOptions, parseMatchFilters } from '@/lib/sports';
import { MatchList } from '@/components/match-list';
import { MatchFilters } from '@/components/match-filters';
import { EmptyState } from '@/components/empty-state';
import { AutoRefresh } from '@/components/auto-refresh';
import { HeroBanner } from '@/components/hero-banner';
import { getPlayer } from '@/lib/auth';
import { TopMatchesRow } from '@/components/top-matches-row';

export const dynamic = 'force-dynamic';
const text = 'Every upcoming match for the next 7 days with pre-match odds on football, basketball, tennis and more. Pick a sport and a day at BetProStar.';
export const metadata = { title: 'Upcoming Matches – Pre-Match Odds for the Next 7 Days', description: text, alternates: { canonical: '/upcoming' }, openGraph: { url: '/upcoming', title: 'Upcoming Matches – Pre-Match Odds', description: text } };

export default async function UpcomingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  // "Show more" loads the next 100 each time (the address keeps how many are shown).
  const shown = Math.min(20, Math.max(1, Number(Array.isArray(query.show) ? query.show[0] : query.show) || 1));
  const pages = (g: ReturnType<typeof parseMatchFilters>) =>
    Promise.all(Array.from({ length: shown }, (_, i) => getMatches({ status: 'upcoming', sport: g.sport, day: g.day, sort: g.sort, limit: 100, offset: i * 100 })));
  // Everything loads at the same time: the sport in the address is trusted for now and checked
  // against the sports list below (an unknown sport is ignored, as before).
  const rawSport = Array.isArray(query.sport) ? query.sport[0] : query.sport;
  const early = parseMatchFilters(query, rawSport && /^[a-z0-9-]{1,40}$/.test(rawSport) ? [rawSport] : []);
  const earlyPages = pages(early);
  const [sports, player, featured] = await Promise.all([getSports(), getPlayer(), getMatches({ featured: true, limit: 20 })]);
  const sportList = sports.ok ? sports.data : [];
  const f = parseMatchFilters(query, sportList.map((s) => s.slug));
  const [first, ...more] = f.sport === early.sport ? await earlyPages : await pages(f);
  const matches = first!;
  const all = matches.ok ? [...matches.data, ...more.flatMap((r) => (r.ok ? r.data : []))] : [];
  const hasMore = all.length === shown * 100;
  const moreHref = () => {
    const sp = new URLSearchParams();
    if (f.sport) sp.set('sport', f.sport);
    if (f.day !== undefined) sp.set('day', String(f.day));
    if (f.sort === 'league') sp.set('sort', 'league');
    sp.set('show', String(shown + 1));
    return `/upcoming?${sp.toString()}`;
  };
  const filtered = Boolean(f.sport || f.day !== undefined);
  return (
    <div className="space-y-3">
      <AutoRefresh seconds={180} />
      <HeroBanner page="upcoming" signedIn={Boolean(player)} />
      <TopMatchesRow matches={featured.ok ? featured.data : []} />
      <h1 className="flex items-center gap-2 px-4 pt-2 text-2xl font-bold lg:px-0">
        <CalendarClock className="size-6 text-brand-600" aria-hidden /> Upcoming matches
      </h1>
      <section aria-label="Upcoming matches" className="space-y-2.5">
        <MatchFilters sports={sportList} basePath="/upcoming" sport={f.sport} day={f.day} sort={f.sort} days={dayOptions()} showDay showSort />
        {!matches.ok ? (
          <EmptyState error title="Couldn't load matches" text="Please check your connection and try again in a moment." />
        ) : all.length === 0 ? (
          filtered ? <EmptyState title="No matches for this choice" text="Try another sport or day." /> : <EmptyState title="No upcoming matches yet" text="Fixtures and odds appear here as soon as our sports data feed publishes them." />
        ) : (
          <>
            <MatchList matches={all} />
            <p className="px-4 text-center text-sm text-muted lg:px-0">
              {all.length} match{all.length === 1 ? '' : 'es'} shown{all.some((m) => !m.mainMarket) ? ' · “Odds soon” means prices have not arrived yet' : ''}
            </p>
            {hasMore && (
              <div className="flex justify-center px-4 pb-2 lg:px-0">
                <Link href={moreHref()} scroll={false} className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-5 py-3 text-sm font-bold text-white shadow-md shadow-brand-600/30 hover:bg-brand-700">
                  Show more matches <ChevronDown className="size-4" aria-hidden />
                </Link>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

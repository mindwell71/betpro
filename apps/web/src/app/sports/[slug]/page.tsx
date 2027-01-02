import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCompetitions, getMatches, getSports } from '@/lib/api';
import { sportEmoji } from '@/lib/sports';
import { SportChips } from '@/components/sport-chips';
import { ownAviatorName } from '@/lib/own-aviator';
import { MatchList } from '@/components/match-list';
import { EmptyState } from '@/components/empty-state';
import { AutoRefresh } from '@/components/auto-refresh';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const sports = await getSports();
  const sport = sports.ok ? sports.data.find((s) => s.slug === slug) : undefined;
  if (!sport) return { title: 'Sports', robots: { index: false, follow: true } };
  const title = `${sport.name} Betting – ${sport.name} Odds & Live Betting`;
  const description = `Bet on ${sport.name.toLowerCase()} at BetProStar: today's matches, the best ${sport.name.toLowerCase()} odds, live betting and cash out.`;
  return { title, description, alternates: { canonical: `/sports/${slug}` }, openGraph: { url: `/sports/${slug}`, title, description } };
}

export default async function SportPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const sp = await searchParams;
  if (!/^[a-z0-9-]{1,40}$/.test(slug)) notFound();

  const status = sp.status === 'live' ? 'live' : undefined;
  const competitionId = typeof sp.competition === 'string' && /^\d{1,9}$/.test(sp.competition) ? Number(sp.competition) : undefined;

  const [sports, matches, comps] = await Promise.all([
    getSports(),
    getMatches({ sport: slug, status, competitionId, limit: 50 }),
    getCompetitions(slug),
  ]);
  const sport = sports.ok ? sports.data.find((s) => s.slug === slug) : undefined;
  if (sports.ok && !sport) notFound();

  const competition = comps.ok && competitionId ? comps.data.find((c) => c.id === competitionId) : undefined;
  const pill = (active: boolean) =>
    `shrink-0 rounded-2xl px-4 py-2.5 font-semibold ${active ? 'bg-brand-600 text-white' : 'bg-brand-50 hover:bg-brand-100'}`;

  return (
    <div className="space-y-4">
      <AutoRefresh seconds={status === 'live' ? 10 : 180} />
      <SportChips sports={sports.ok ? sports.data : []} active={slug} ownAviator={await ownAviatorName()} />
      <h1 className="flex items-center gap-2 px-4 text-2xl font-bold lg:px-0">
        <span aria-hidden>{sport ? sportEmoji(sport.icon) : '🏆'}</span>
        {sport?.name ?? slug}
        {competition && <span className="truncate text-base font-semibold text-muted">· {competition.name}</span>}
      </h1>
      <nav className="no-scrollbar flex gap-2 overflow-x-auto px-4 lg:px-0" aria-label="Filters">
        <Link href={`/sports/${slug}`} className={pill(!status && !competitionId)}>All</Link>
        <Link href={`/sports/${slug}?status=live`} className={pill(status === 'live')}>Live</Link>
        {comps.ok &&
          comps.data.map((c) => (
            <Link key={c.id} href={`/sports/${slug}?competition=${c.id}`} className={pill(c.id === competitionId)}>
              {c.name}
            </Link>
          ))}
      </nav>
      {!matches.ok ? (
        <EmptyState error title="Couldn't load matches" text="Please try again in a moment." />
      ) : matches.data.length === 0 ? (
        <EmptyState title="No matches right now" text="New fixtures and odds appear here as soon as they are published." />
      ) : (
        <MatchList matches={matches.data} />
      )}
    </div>
  );
}

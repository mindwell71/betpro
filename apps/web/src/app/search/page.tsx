import { Search } from 'lucide-react';
import { getMatches } from '@/lib/api';
import { MatchList } from '@/components/match-list';
import { EmptyState } from '@/components/empty-state';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Search matches', robots: { index: false, follow: true } };

export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 60) ?? '';
  const result = q.length >= 2 ? await getMatches({ q, limit: 100 }) : null;
  return (
    <div className="space-y-3">
      <form action="/search" role="search" className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-line bg-white px-3.5 py-2.5 lg:mx-0 lg:mt-0">
        <Search className="size-5 shrink-0 text-muted" aria-hidden />
        <input type="search" name="q" defaultValue={q} minLength={2} maxLength={60} required placeholder="Search teams, leagues or countries" aria-label="Search matches" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted" />
        <button className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-bold text-white">Search</button>
      </form>
      {q.length >= 2 && <h1 className="px-4 text-xl font-bold lg:px-0">Matches for “{q}”</h1>}
      {result === null ? (
        <EmptyState title="Find a match" text="Type at least 2 letters of a team, league or country." />
      ) : !result.ok ? (
        <EmptyState error title="Couldn't search right now" text="Please try again in a moment." />
      ) : result.data.length === 0 ? (
        <EmptyState title="No matches found" text="Check the spelling, or try the team's short name." />
      ) : (
        <MatchList matches={result.data} />
      )}
    </div>
  );
}

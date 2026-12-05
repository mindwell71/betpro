import Link from 'next/link';
import { ChevronLeft, ListChecks } from 'lucide-react';
import { getMatches } from '@/lib/api';
import { MatchList } from '@/components/match-list';
import { EmptyState } from '@/components/empty-state';
import { AutoRefresh } from '@/components/auto-refresh';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your leagues', robots: { index: false, follow: true } };

/** Matches of the leagues a player ticked in the countries / leagues list. */
export default async function PickedLeaguesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).ids;
  const ids = [...new Set(((Array.isArray(raw) ? raw[0] : raw) ?? '').split(',').filter((v) => /^\d{1,9}$/.test(v)))].slice(0, 50);
  const result = ids.length ? await getMatches({ competitions: ids.join(','), limit: 200 }) : null;
  const leagues = result?.ok ? new Set(result.data.map((m) => m.competition.id)).size : 0;
  return (
    <div className="space-y-3">
      <AutoRefresh seconds={180} />
      <div className="flex items-center gap-2 px-4 pt-2 lg:px-0">
        <Link href="/?tab=countries" className="grid size-9 place-items-center rounded-lg hover:bg-surface" aria-label="Back to countries">
          <ChevronLeft className="size-5" aria-hidden />
        </Link>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <ListChecks className="size-6 text-brand-600" aria-hidden /> Your leagues
        </h1>
      </div>
      {result === null ? (
        <EmptyState title="No leagues picked" text="Tick leagues or whole countries in the Countries list, then tap Show matches." />
      ) : !result.ok ? (
        <EmptyState error title="Couldn't load matches" text="Please try again in a moment." />
      ) : result.data.length === 0 ? (
        <EmptyState title="No matches in these leagues right now" text="Pick other leagues, or come back later." />
      ) : (
        <>
          <p className="px-4 text-sm text-muted lg:px-0">
            {result.data.length} match{result.data.length === 1 ? '' : 'es'} in {leagues} league{leagues === 1 ? '' : 's'}
          </p>
          <MatchList matches={result.data} />
        </>
      )}
    </div>
  );
}

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { getSports } from '@/lib/api';
import { sportEmoji } from '@/lib/sports';
import { EmptyState } from '@/components/empty-state';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'All Sports – Football, Basketball, Tennis Betting', description: 'Browse every sport at BetProStar: football, basketball, tennis and more, with pre-match and live odds.', alternates: { canonical: '/sports' }, openGraph: { url: '/sports', title: 'All Sports – Football, Basketball, Tennis Betting', description: 'Browse every sport at BetProStar: football, basketball, tennis and more, with pre-match and live odds.' } };

export default async function SportsPage() {
  const sports = await getSports();
  return (
    <div className="space-y-4 pt-4 lg:pt-0">
      <h1 className="px-4 text-2xl font-bold lg:px-0">All sports</h1>
      {!sports.ok ? (
        <EmptyState error title="Couldn't load sports" text="Please try again in a moment." />
      ) : sports.data.length === 0 ? (
        <EmptyState title="No sports yet" text="Sports will appear here once they are configured." />
      ) : (
        <ul className="divide-y divide-line overflow-hidden border-y border-line bg-white lg:rounded-2xl lg:border">
          {sports.data.map((s) => (
            <li key={s.slug}>
              <Link href={`/sports/${s.slug}`} className="flex items-center gap-3 px-4 py-4 hover:bg-surface">
                <span className="text-2xl" aria-hidden>{sportEmoji(s.icon)}</span>
                <span className="flex-1 font-semibold">{s.name}</span>
                <span className="text-sm text-muted">{s.eventCount} {s.eventCount === 1 ? 'match' : 'matches'}</span>
                <ChevronRight className="size-4 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

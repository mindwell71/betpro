import { getSports } from '@/lib/api';
import { MenuHeading } from '@/components/side-menu';
import { SportsHub } from './sports-hub';
import { EmptyState } from '@/components/empty-state';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'All Sports – Football, Basketball, Tennis Betting', description: 'Browse every sport at BetProStar: football, basketball, tennis and more, with pre-match and live odds.', alternates: { canonical: '/sports' }, openGraph: { url: '/sports', title: 'All Sports – Football, Basketball, Tennis Betting', description: 'Browse every sport at BetProStar: football, basketball, tennis and more, with pre-match and live odds.' } };

export default async function SportsPage() {
  const sports = await getSports();
  return (
    <div className="space-y-4 pt-4 lg:pt-0">
      <div className="px-4 lg:px-0">
        <MenuHeading as="h1">
          <span className="sr-only">All sports: </span>Sports
        </MenuHeading>
      </div>
      {!sports.ok ? (
        <EmptyState error title="Couldn't load sports" text="Please try again in a moment." />
      ) : sports.data.length === 0 ? (
        <EmptyState title="No sports yet" text="Sports will appear here once they are configured." />
      ) : (
        <div className="px-4 lg:px-0">
          <SportsHub sports={sports.data} />
        </div>
      )}
    </div>
  );
}

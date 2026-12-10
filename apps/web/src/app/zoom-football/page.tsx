import { apiCall, getPlayer } from '@/lib/auth';
import { ZoomApp } from '@/components/zoom/zoom-app';
import type { ZoomOverview } from '@/components/zoom/types';

const DESCRIPTION = 'Zoom Football at BetProStar: virtual Premier League, La Liga, Serie A, Bundesliga and Ligue 1 matches of 30 minutes (two 15-minute halves), 24/7, with live scores, standings and odds.';
export const metadata = { title: 'Zoom Football', description: DESCRIPTION, alternates: { canonical: '/zoom-football' }, openGraph: { url: '/zoom-football', title: 'Zoom Football', description: DESCRIPTION } };
export const dynamic = 'force-dynamic';

export default async function ZoomFootballPage() {
  const [overview, player] = await Promise.all([apiCall<ZoomOverview>('/zoom'), getPlayer()]);
  return <ZoomApp initial={overview.ok ? overview.data : null} signedIn={Boolean(player)} />;
}

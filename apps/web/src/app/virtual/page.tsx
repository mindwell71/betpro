import { apiCall, getPlayer } from '@/lib/auth';
import { ZoomApp } from '@/components/zoom/zoom-app';
import type { ZoomOverview } from '@/components/zoom/types';

const DESCRIPTION = 'Virtual Soccer at BetProStar: Premier League, La Liga, Serie A, Bundesliga and Ligue 1 teams in their own virtual leagues, 1.5-minute halves, a new round every few minutes, 24/7.';
export const metadata = { title: 'Virtual Soccer', description: DESCRIPTION, alternates: { canonical: '/virtual' }, openGraph: { url: '/virtual', title: 'Virtual Soccer', description: DESCRIPTION } };
export const dynamic = 'force-dynamic';

export default async function VirtualSoccerPage() {
  const [overview, player] = await Promise.all([apiCall<ZoomOverview>('/virtual'), getPlayer()]);
  return <ZoomApp product="virtual" initial={overview.ok ? overview.data : null} signedIn={Boolean(player)} />;
}

import { Compass } from 'lucide-react';
import { ComingSoonGame, type PlayableGame } from '@/components/coming-soon-game';
import { apiCall } from '@/lib/auth';

const DESCRIPTION = 'Navigator at BetProStar: a fast crash-style game. Set your stake, watch the multiplier grow and cash out in time.';
export const metadata = { title: 'Navigator', description: DESCRIPTION, alternates: { canonical: '/navigator' }, openGraph: { url: '/navigator', title: 'Navigator', description: DESCRIPTION } };

export const dynamic = 'force-dynamic';

export default async function NavigatorPage() {
  // The Navigator game through the casino provider (HZURA), once it is connected.
  const r = await apiCall<{ game: PlayableGame | null }>('/casino/featured/navigator');
  return (
    <ComingSoonGame
      title="Navigator"
      intro="A fast crash-style game: set your stake, watch the multiplier grow on the journey and cash out before it ends."
      icon={<Compass className="size-8" aria-hidden />}
      colour={{ gradient: 'to-cyan-900', badge: 'bg-cyan-600' }}
      steps={[
        { title: 'Stake', text: 'Choose how much to play before the round starts.' },
        { title: 'Watch it grow', text: 'The multiplier rises from 1.00× as the journey goes on.' },
        { title: 'Cash out in time', text: 'Cash out before the round ends to win your stake × the multiplier.' },
      ]}
      game={r.ok ? r.data.game : null}
    />
  );
}

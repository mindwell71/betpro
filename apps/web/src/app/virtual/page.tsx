import { MonitorPlay } from 'lucide-react';
import { ComingSoonGame } from '@/components/coming-soon-game';

const DESCRIPTION = 'Virtual sports at BetProStar: computer-simulated football and more, a new match every few minutes, day and night.';
export const metadata = { title: 'Virtual Sports', description: DESCRIPTION, alternates: { canonical: '/virtual' }, openGraph: { url: '/virtual', title: 'Virtual Sports', description: DESCRIPTION } };

export default function VirtualPage() {
  return (
    <ComingSoonGame
      title="Virtual"
      intro="Computer-simulated football and other sports, with a new match every few minutes, day and night."
      icon={<MonitorPlay className="size-8" aria-hidden />}
      colour={{ gradient: 'to-violet-900', badge: 'bg-violet-600' }}
      steps={[
        { title: 'Pick a match', text: 'Virtual matches start every few minutes, with odds like real matches.' },
        { title: 'Place your bet', text: 'Choose the result, goals or another market and your stake.' },
        { title: 'Watch it play', text: 'The match is shown in a few minutes and your ticket is settled at the end.' },
      ]}
    />
  );
}

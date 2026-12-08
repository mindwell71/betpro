import { Zap } from 'lucide-react';
import { ComingSoonGame } from '@/components/coming-soon-game';

const DESCRIPTION = 'Zoom Football at BetProStar: fast football matches decided in minutes, with results straight away.';
export const metadata = { title: 'Zoom Football', description: DESCRIPTION, alternates: { canonical: '/zoom-football' }, openGraph: { url: '/zoom-football', title: 'Zoom Football', description: DESCRIPTION } };

export default function ZoomFootballPage() {
  return (
    <ComingSoonGame
      title="Zoom Football"
      intro="Fast football: short matches decided in minutes, so you know your result straight away."
      icon={<Zap className="size-8" aria-hidden />}
      colour={{ gradient: 'to-amber-800', badge: 'bg-amber-500' }}
      steps={[
        { title: 'Choose a match', text: 'Zoom matches run back to back, all day.' },
        { title: 'Bet', text: 'Pick the result or the goals and set your stake.' },
        { title: 'Result in minutes', text: 'The match is over in minutes and winnings go straight to your balance.' },
      ]}
    />
  );
}

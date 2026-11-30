import { getPlayer } from '@/lib/auth';
import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'My bets' };

export default async function MyBetsPage() {
  const player = await getPlayer();
  if (player) {
    return (
      <InfoPage icon="🎟️" title="No bets yet" cta={{ href: '/', label: 'Browse matches' }}>
        <p>Your open and settled bets will appear here once betting opens.</p>
      </InfoPage>
    );
  }
  return (
    <InfoPage icon="🎟️" title="Your bets live here" cta={{ href: '/login?next=/my-bets', label: 'Log in' }}>
      <p>Log in to see your open and settled bets.</p>
    </InfoPage>
  );
}

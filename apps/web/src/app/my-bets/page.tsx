import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'My bets' };

export default function MyBetsPage() {
  return (
    <InfoPage icon="🎟️" title="Your bets live here" cta={{ href: '/login', label: 'Log in' }}>
      <p>Log in to see your open and settled bets.</p>
    </InfoPage>
  );
}

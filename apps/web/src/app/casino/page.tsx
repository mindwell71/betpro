import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Casino & Crash Games', description: 'Casino and crash games at BetProStar, including Aviator, coming soon.', alternates: { canonical: '/casino' }, openGraph: { url: '/casino', title: 'Casino & Crash Games', description: 'Casino and crash games at BetProStar, including Aviator, coming soon.' } };

export default function CasinoPage() {
  return (
    <InfoPage icon="🎰" title="Casino is coming soon" cta={{ href: '/', label: 'Back to sports' }}>
      <p>Crash games, slots and live tables are on the way.</p>
    </InfoPage>
  );
}

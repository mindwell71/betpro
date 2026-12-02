import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Responsible Gambling', description: "Stay in control: BetProStar's responsible gambling tips, limits and where to get help.", alternates: { canonical: '/responsible-gambling' }, openGraph: { url: '/responsible-gambling', title: 'Responsible Gambling', description: "Stay in control: BetProStar's responsible gambling tips, limits and where to get help." } };

export default function ResponsibleGamblingPage() {
  return (
    <InfoPage icon="🛟" title="Responsible gambling">
      <p>Betting should be fun. Only bet what you can afford to lose, and never chase losses.</p>
      <p>Deposit limits, time-outs and self-exclusion will be available in your account settings.</p>
      <p>Only adults aged 18 or over may use BetProStar.</p>
    </InfoPage>
  );
}

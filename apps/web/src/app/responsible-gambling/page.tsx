import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Responsible gambling' };

export default function ResponsibleGamblingPage() {
  return (
    <InfoPage icon="🛟" title="Responsible gambling">
      <p>Betting should be fun. Only bet what you can afford to lose, and never chase losses.</p>
      <p>Deposit limits, time-outs and self-exclusion will be available in your account settings.</p>
      <p>Only adults aged 18 or over may use BetProStar.</p>
    </InfoPage>
  );
}

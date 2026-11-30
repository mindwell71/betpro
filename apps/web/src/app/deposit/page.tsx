import { redirect } from 'next/navigation';
import { getPlayer } from '@/lib/auth';
import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Deposit' };

export default async function DepositPage() {
  if (!(await getPlayer())) redirect('/login?next=/deposit');
  return (
    <InfoPage icon="💳" title="Deposits are coming soon" cta={{ href: '/', label: 'Back to matches' }}>
      <p>Mobile money and card deposits will be available here once payments are connected.</p>
      <p>Your balance is $0.00.</p>
    </InfoPage>
  );
}

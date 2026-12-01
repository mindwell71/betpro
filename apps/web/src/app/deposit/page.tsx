import { redirect } from 'next/navigation';
import { getPlayer } from '@/lib/auth';
import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Deposit' };

export default async function DepositPage() {
  if (!(await getPlayer())) redirect('/login?next=/deposit');
  return (
    <InfoPage icon="💳" title="Online deposits are coming soon" cta={{ href: '/wallet', label: 'View my wallet' }}>
      <p>Mobile money and card deposits will be available here once payments are connected.</p>
      <p>Until then, deposits are recorded for you by BetProStar staff.</p>
    </InfoPage>
  );
}

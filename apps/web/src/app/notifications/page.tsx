import { redirect } from 'next/navigation';
import { getPlayer } from '@/lib/auth';
import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Notifications' };

export default async function NotificationsPage() {
  if (!(await getPlayer())) redirect('/login?next=/notifications');
  return (
    <InfoPage icon="✉️" title="No notifications yet" cta={{ href: '/', label: 'Back to matches' }}>
      <p>Messages about your deposits, withdrawals and bets will appear here.</p>
    </InfoPage>
  );
}

import { ComingSoon } from '@/components/ui';
export const metadata = { title: 'Players' };
export default function Page() {
  return <ComingSoon title="Players" phase="Phase 1 (accounts) and Phase 9 (admin)" items={['Search players by phone, email or ID', 'See balance, bets and login history', 'Verify identity (KYC) and set limits', 'Suspend or close accounts']} />;
}

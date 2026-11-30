import { ComingSoon } from '@/components/ui';
export const metadata = { title: 'Payments' };
export default function Page() {
  return <ComingSoon title="Payments" phase="Phase 8 (deposits & withdrawals)" items={['Review deposits confirmed by the payment provider', 'Approve or reject withdrawals', 'Daily totals per payment method', 'Flag unusual activity']} />;
}

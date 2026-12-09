import { apiRequest, canWrite, type Me } from '@/lib/api';
import { Card, PageHeader } from '@/components/ui';
import { BulkBonusForm } from './bulk-form';

export const metadata = { title: 'Bulk bonus' };

/** Most bonus one bulk grant can give or take back per player (the API checks it too). */
const MAX_USD = 500;

export default async function BulkBonusPage() {
  const me = await apiRequest<Me>('/me');
  return (
    <>
      <PageHeader
        title="Bulk bonus"
        subtitle="Give every player (or a group) a bonus at once, or take bonus back. Only the Bonus wallet is ever touched: deposits and winnings never are. Suspended and frozen players are always left out."
      />
      <Card className="mb-4 p-4">
        <h2 className="mb-3 font-bold">New bulk grant</h2>
        <BulkBonusForm disabled={!canWrite(me.role)} maxUsd={MAX_USD} />
      </Card>
      <p className="text-sm text-muted">Every bonus given appears under Bonuses and in Promotions → Latest rewards; every action is in the Audit log.</p>
    </>
  );
}

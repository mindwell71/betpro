import { apiRequest, type Me } from '@/lib/api';
import { Card, PageHeader } from '@/components/ui';
import { GeoLockForm } from './form';

export const metadata = { title: 'Countries' };

export interface GeoLock {
  enabled: boolean;
  countries: string[];
  allowUnknown: boolean;
  database: { loaded: boolean; updatedAt: string | null };
  yourCountry: string | null;
}

/** Geo lock: BetProStar works only in the countries the owner turns on. */
export default async function CountriesPage() {
  const me = await apiRequest<Me>('/me');
  if (me.role !== 'owner') return <Card className="p-6 text-sm">Only the owner can change countries.</Card>;
  const g = await apiRequest<GeoLock>('/geo-lock');
  return (
    <>
      <PageHeader title="Countries" subtitle="Choose the countries BetProStar works in. Visitors from other countries see “Not available in your country” and cannot log in, register, bet or pay." />
      <GeoLockForm initial={g} />
    </>
  );
}

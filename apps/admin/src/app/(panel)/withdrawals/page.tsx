import PaymentsPage from '../payments/page';

export const metadata = { title: 'Withdrawals' };

/** The "Withdrawals" menu item: players' EcoCash withdrawal requests, waiting ones first. */
export default async function WithdrawalsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return PaymentsPage({ searchParams: Promise.resolve({ ...sp, view: 'withdrawals', base: 'withdrawals' }) });
}

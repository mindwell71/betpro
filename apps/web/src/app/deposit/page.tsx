import { redirect } from 'next/navigation';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { CashierSheet, type ActiveBonus, type CashierOptions } from './cashier';
import type { ManualDepositInfo, WithdrawalCheck, WithdrawalView } from './actions';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Deposit', robots: PRIVATE_PAGE };

export default async function DepositPage({ searchParams }: { searchParams: Promise<{ tab?: string; payment?: string }> }) {
  const player = await getPlayer();
  if (!player) redirect('/login?next=/deposit');
  const token = await getToken();
  const sp = await searchParams;
  const [options, wallet, withdrawals, bonuses, check, manual] = await Promise.all([
    apiCall<CashierOptions>('/payments/options'),
    apiCall<{ balanceCents: number }>('/wallet', { token }),
    apiCall<WithdrawalView[]>('/payments/withdrawals', { token }),
    apiCall<{ wagering: ActiveBonus[] }>('/bonuses', { token }),
    apiCall<WithdrawalCheck>('/payments/withdrawal-check', { token }),
    apiCall<ManualDepositInfo>('/manual-deposits', { token }),
  ]);
  return (
    <CashierSheet
      options={options.ok ? options.data : null}
      balanceCents={wallet.ok ? wallet.data.balanceCents : 0}
      phone={player.phone}
      fullName={player.fullName}
      initialTab={sp.tab === 'withdraw' ? 'withdraw' : 'deposit'}
      returnedPayment={sp.payment && /^\d{1,9}$/.test(sp.payment) ? Number(sp.payment) : null}
      withdrawals={withdrawals.ok ? withdrawals.data : []}
      activeBonuses={bonuses.ok ? bonuses.data.wagering : []}
      withdrawalCheck={check.ok ? check.data : null}
      manual={manual.ok ? manual.data : null}
    />
  );
}

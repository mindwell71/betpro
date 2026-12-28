import Link from 'next/link';
import { redirect } from 'next/navigation';
import { formatUsd } from '@betpro/shared';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Wallet', robots: PRIVATE_PAGE };

export default async function WalletPage() {
  const player = await getPlayer();
  if (!player) redirect('/login?next=/wallet');
  const token = (await getToken())!;
  const bal = await apiCall<{ balanceCents: number; bonusBalanceCents?: number }>('/wallet', { token });
  return (
    <div className="space-y-4 px-4 pt-4 lg:px-0 lg:pt-0">
      <section className="rounded-3xl bg-navy-900 p-5 text-white">
        <p className="text-sm text-white/70">Balance</p>
        <p className="text-4xl font-black tabular-nums">{formatUsd(bal.ok ? bal.data.balanceCents : 0)}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Link href="/deposit" className="inline-block rounded-xl bg-go-600 px-4 py-2 text-sm font-bold text-white">Deposit</Link>
          <Link href="/deposit?tab=withdraw" className="inline-block rounded-xl bg-white/10 px-4 py-2 text-sm font-bold text-white">Withdraw</Link>
          <Link href="/bonuses" className="ml-auto text-sm text-white/80 hover:text-white">
            Bonus account <b className="tabular-nums text-white">{formatUsd(bal.ok ? (bal.data.bonusBalanceCents ?? 0) : 0)}</b>
          </Link>
        </div>
      </section>
      <nav className="grid grid-cols-2 gap-3 text-sm font-semibold" aria-label="Your money">
        <Link href="/my-bets" className="rounded-2xl border border-line bg-white p-4 hover:bg-surface">🎟️ My bets</Link>
        <Link href="/deposit?tab=withdraw" className="rounded-2xl border border-line bg-white p-4 hover:bg-surface">💸 My withdrawals</Link>
      </nav>
    </div>
  );
}

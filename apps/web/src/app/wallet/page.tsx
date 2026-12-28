import Link from 'next/link';
import { redirect } from 'next/navigation';
import { formatUsd } from '@betpro/shared';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { PRIVATE_PAGE } from '@/lib/site';
import { TicketCard, type TicketView } from '@/components/ticket-card';

export const metadata = { title: 'Wallet', robots: PRIVATE_PAGE };

export default async function WalletPage() {
  const player = await getPlayer();
  if (!player) redirect('/login?next=/wallet');
  const token = (await getToken())!;
  const [bal, bets] = await Promise.all([
    apiCall<{ balanceCents: number; bonusBalanceCents?: number }>('/wallet', { token }),
    apiCall<{ data: TicketView[] }>('/tickets?page=1&pageSize=10', { token }),
  ]);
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
      <section className="overflow-hidden rounded-2xl border border-line bg-white" aria-label="Bet history">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-bold">Bet history</h2>
          <Link href="/my-bets" className="text-sm font-semibold text-brand-600">All my bets →</Link>
        </div>
        {!bets.ok || bets.data.data.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No bets yet.</p>
        ) : (
          <div className="space-y-3 bg-surface p-3">
            {bets.data.data.map((t) => (
              <div key={t.id} data-testid="wallet-bet">
                <TicketCard t={t} />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

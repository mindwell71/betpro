import Link from 'next/link';
import { redirect } from 'next/navigation';
import { formatUsd } from '@betpro/shared';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Wallet', robots: PRIVATE_PAGE };

interface Entry { id: number; amountCents: number; balanceAfterCents: number; createdAt: string; kind: string; description: string | null }

const KIND: Record<string, string> = {
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  stake: 'Bet placed',
  payout: 'Winnings',
  cashout: 'Cash out',
  refund: 'Refund',
  adjustment: 'Adjustment',
  commission: 'Winnings deduction (old tickets)',
  correction: 'Result correction',
  agent_payout: 'Agent commission',
  casino_bet: 'Casino bet',
  casino_win: 'Casino win',
  casino_refund: 'Casino refund',
};

export default async function WalletPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const player = await getPlayer();
  if (!player) redirect('/login?next=/wallet');
  const token = (await getToken())!;
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const [bal, hist] = await Promise.all([
    apiCall<{ balanceCents: number; bonusBalanceCents?: number }>('/wallet', { token }),
    apiCall<{ data: Entry[]; total: number; pageSize: number }>(`/wallet/transactions?page=${page}&pageSize=25`, { token }),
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
      <section className="overflow-hidden rounded-2xl border border-line bg-white">
        <h2 className="border-b border-line px-4 py-3 font-bold">Transactions</h2>
        {!hist.ok || hist.data.data.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No transactions yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {hist.data.data.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{KIND[e.kind] ?? e.kind}</p>
                  <p className="truncate text-xs text-muted">
                    {new Date(e.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    {e.description ? ` · ${e.description}` : ''}
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  <p className={`font-bold ${e.amountCents > 0 ? 'text-green-700' : ''}`}>{e.amountCents > 0 ? '+' : '−'}{formatUsd(Math.abs(e.amountCents))}</p>
                  <p className="text-xs text-muted">{formatUsd(e.balanceAfterCents)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {hist.ok && hist.data.total > hist.data.pageSize && (
        <div className="flex justify-between text-sm">
          {page > 1 ? <Link className="font-semibold text-brand-600" href={`/wallet?page=${page - 1}`}>Previous</Link> : <span />}
          {page * hist.data.pageSize < hist.data.total && <Link className="font-semibold text-brand-600" href={`/wallet?page=${page + 1}`}>Next</Link>}
        </div>
      )}
    </div>
  );
}

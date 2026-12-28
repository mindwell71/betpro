import Link from 'next/link';
import { apiRequest } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export const metadata = { title: 'Transactions' };

interface Tx {
  id: number;
  amountCents: number;
  balanceAfterCents: number;
  createdAt: string;
  kind: string;
  reference: string | null;
  description: string | null;
  account: 'main' | 'bonus';
  player: { id: number; name: string | null; phone: string } | null;
}

const KINDS: [string, string][] = [
  ['', 'All'],
  ['deposit', 'Deposits'],
  ['withdrawal', 'Withdrawals'],
  ['stake', 'Bets'],
  ['payout', 'Winnings'],
  ['cashout', 'Cash outs'],
  ['refund', 'Refunds'],
  ['casino_bet', 'Casino bets'],
  ['casino_win', 'Casino wins'],
  ['bonus', 'Bonuses'],
  ['adjustment', 'Staff adjustments'],
  ['agent_payout', 'Agent pay'],
  ['worker_salary', 'Worker pay'],
];
const LABEL: Record<string, string> = Object.fromEntries(KINDS.filter(([k]) => k));
Object.assign(LABEL, { casino_refund: 'Casino refund', bonus_stake: 'Bonus bet', bonus_refund: 'Bonus refund', bonus_expired: 'Bonus expired', correction: 'Correction' });

/** Every money movement on players' balances, newest first. */
export default async function TransactionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const kind = KINDS.some(([k]) => k === sp.kind) ? (sp.kind ?? '') : '';
  const page = Math.max(1, Number(sp.page) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '50', ...(kind && { kind }), ...(sp.q && { search: sp.q.slice(0, 60) }), ...(sp.from && { from: sp.from }), ...(sp.to && { to: sp.to }) });
  const r = await apiRequest<{ data: Tx[]; total: number; inCents: number; outCents: number; pageSize: number }>(`/transactions?${qs}`);
  const link = (p: Record<string, string>) => `/transactions?${new URLSearchParams({ ...(kind && { kind }), ...(sp.q && { q: sp.q }), ...(sp.from && { from: sp.from }), ...(sp.to && { to: sp.to }), ...p })}`;
  return (
    <>
      <PageHeader title="Transactions" subtitle="Every money movement on players' balances, newest first: deposits, withdrawals, bets, winnings, casino, bonuses and staff changes." />

      <form className="mb-3 flex flex-wrap items-end gap-2" role="search" aria-label="Find transactions">
        {kind && <input type="hidden" name="kind" value={kind} />}
        <label className="text-sm font-semibold">
          Player name, phone, ID or reference
          <input name="q" defaultValue={sp.q ?? ''} placeholder="e.g. Tendai or 0771…" className="mt-1 block w-64 rounded-lg border border-line bg-white px-3 py-2 text-sm" />
        </label>
        <label className="text-sm font-semibold">From<input type="date" name="from" defaultValue={sp.from ?? ''} className="mt-1 block rounded-lg border border-line bg-white px-3 py-2 text-sm" /></label>
        <label className="text-sm font-semibold">To<input type="date" name="to" defaultValue={sp.to ?? ''} className="mt-1 block rounded-lg border border-line bg-white px-3 py-2 text-sm" /></label>
        <button className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white">Search</button>
        {(sp.q || sp.from || sp.to) && <Link href={kind ? `/transactions?kind=${kind}` : '/transactions'} className="py-2 text-sm font-semibold text-brand-600">Clear</Link>}
      </form>

      <nav className="mb-3 flex flex-wrap gap-1.5" aria-label="Type">
        {KINDS.map(([k, l]) => (
          <Link key={k || 'all'} href={link({ kind: k })} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${k === kind ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}>
            {l}
          </Link>
        ))}
      </nav>

      <p className="mb-2 text-sm text-muted" data-testid="tx-summary">
        {r.total.toLocaleString('en-US')} transaction{r.total === 1 ? '' : 's'} · in <b className="text-green-700">{formatUsd(r.inCents)}</b> · out <b className="text-red-600">{formatUsd(r.outCents)}</b>
      </p>

      <Card className="overflow-x-auto">
        {r.data.length === 0 ? (
          <Empty>No transactions match.</Empty>
        ) : (
          <table className="w-full min-w-[760px] text-sm" aria-label="Transactions">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">When</th><th className="px-4 py-2.5">Player</th><th className="px-4 py-2.5">Type</th><th className="px-4 py-2.5">Details</th><th className="px-4 py-2.5 text-right">Amount</th><th className="px-4 py-2.5 text-right">Balance after</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {r.data.map((t) => (
                <tr key={t.id} data-testid="tx-row">
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted"><LocalTime iso={t.createdAt} /></td>
                  <td className="px-4 py-2.5">
                    {t.player ? (
                      <Link href={`/users/${t.player.id}`} className="block font-semibold text-brand-600 hover:underline">{t.player.name ?? `Player #${t.player.id}`}</Link>
                    ) : (
                      <span className="text-muted">Deleted player</span>
                    )}
                    {t.player && <span className="block text-xs tabular-nums text-muted">{t.player.phone}</span>}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-semibold">{LABEL[t.kind] ?? t.kind}</span>
                    {t.account === 'bonus' && <span className="ml-1 rounded bg-amber-100 px-1.5 text-[11px] font-bold text-amber-800">bonus</span>}
                  </td>
                  <td className="max-w-xs px-4 py-2.5 text-xs text-muted">{t.description ?? t.reference}</td>
                  <td className={`px-4 py-2.5 text-right font-bold tabular-nums ${t.amountCents > 0 ? 'text-green-700' : 'text-red-600'}`}>{t.amountCents > 0 ? '+' : '−'}{formatUsd(Math.abs(t.amountCents))}</td>
                  <td className="px-4 py-2.5 text-right text-xs tabular-nums text-muted">{formatUsd(t.balanceAfterCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <div className="mt-3 flex justify-between text-sm">
        {page > 1 ? <Link href={link({ page: String(page - 1) })} className="font-semibold text-brand-600">← Newer</Link> : <span />}
        {page * r.pageSize < r.total && <Link href={link({ page: String(page + 1) })} className="font-semibold text-brand-600">Older →</Link>}
      </div>
    </>
  );
}

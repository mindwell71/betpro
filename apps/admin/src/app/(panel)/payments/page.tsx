import Link from 'next/link';
import { apiRequest, canWrite, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { DecideWithdrawal } from './decide';

export const metadata = { title: 'Payments' };

interface Withdrawal {
  id: number; userId: number; playerName: string | null; playerPhone: string; fullName: string; ecocashNumber: string;
  amountCents: number; feeCents: number; forfeitedCents: number; status: 'pending' | 'paid' | 'rejected'; adminNote: string | null; createdAt: string; decidedAt: string | null;
}
type Page<T> = { data: T[]; total: number; page: number; pageSize: number };

const W_CLS = { pending: 'bg-amber-100 text-amber-800', paid: 'bg-green-100 text-green-800', rejected: 'bg-red-100 text-red-700' } as const;
const local = (e164: string) => e164.replace(/^\+263/, '0');

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const view = 'withdrawals';
  const statuses = ['pending', 'paid', 'rejected', ''];
  const status = statuses.includes(sp.status ?? 'pending') ? (sp.status ?? 'pending') : '';
  const page = Math.max(1, Number(sp.page) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '50', ...(status && { status }) });
  const me = await apiRequest<Me>('/me');
  const writable = canWrite(me.role);
  const href = (p: Record<string, string>) => `/payments?${new URLSearchParams({ view, ...p })}`;

  return (
    <>
      <PageHeader title="Withdrawals" subtitle="EcoCash withdrawals wait here for your approval. EcoCash deposits are checked on the EcoCash deposits page." />
      <nav className="mb-4 flex flex-wrap gap-1.5" aria-label="Status">
        {statuses.map((s) => (
          <Link key={s || 'all'} href={href({ status: s })} className={`rounded-lg px-3 py-1.5 text-sm font-semibold capitalize ${s === status ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}>
            {s ? (s === 'pending' ? 'Waiting for approval' : s === 'paid' ? 'Sent' : s) : 'All'}
          </Link>
        ))}
      </nav>
      <Withdrawals qs={qs} writable={writable} pageHref={(p) => href({ status, page: String(p) })} />
    </>
  );
}

async function Withdrawals({ qs, writable, pageHref }: { qs: URLSearchParams; writable: boolean; pageHref: (p: number) => string }) {
  const list = await apiRequest<Page<Withdrawal> & { pending: { count: number; amountCents: number } }>(`/payments/withdrawals?${qs}`);
  return (
    <>
      <p className="mb-3 text-sm">
        <b>{list.pending.count}</b> waiting for approval, <b>{formatUsd(list.pending.amountCents)}</b> in total. Players are told withdrawals take 2 to 5 minutes: send the money on EcoCash, then tap Approve.
      </p>
      <Card className="overflow-x-auto">
        {list.data.length === 0 ? (
          <Empty>No withdrawals here.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Requested</th><th className="px-4 py-2.5">Player</th><th className="px-4 py-2.5">Full name</th><th className="px-4 py-2.5">EcoCash</th><th className="px-4 py-2.5">Amount</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5" /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.map((w) => (
                <tr key={w.id} className="align-top">
                  <td className="px-4 py-2.5 text-xs"><LocalTime iso={w.createdAt} /><span className="block text-muted">#{w.id}</span></td>
                  <td className="px-4 py-2.5"><Link href={`/users/${w.userId}`} className="font-semibold text-brand-600 hover:underline">{w.playerName ?? 'Player'}</Link><span className="block text-xs text-muted">{w.playerPhone}</span></td>
                  <td className="px-4 py-2.5 font-semibold">{w.fullName}</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">{local(w.ecocashNumber)}</td>
                  <td className="px-4 py-2.5 text-base font-bold tabular-nums">
                    {formatUsd(w.amountCents)}
                    {w.feeCents > 0 && <span className="block text-xs font-normal text-muted">fee {formatUsd(w.feeCents)} kept</span>}
                    {w.forfeitedCents > 0 && <span className="block text-xs font-normal text-muted">free-bet winnings {formatUsd(w.forfeitedCents)} taken back</span>}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${W_CLS[w.status]}`}>{w.status === 'pending' ? 'waiting' : w.status === 'paid' ? 'sent' : 'rejected'}</span>
                    {w.adminNote && <span className="mt-1 block max-w-48 text-xs text-muted">{w.adminNote}</span>}
                  </td>
                  <td className="px-4 py-2.5">{w.status === 'pending' && writable && <DecideWithdrawal id={w.id} amount={formatUsd(w.amountCents)} number={local(w.ecocashNumber)} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={pageHref} />
    </>
  );
}

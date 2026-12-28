import Link from 'next/link';
import { apiRequest, canWrite, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { ApproveDeposit, CheckDeposit, DecideWithdrawal } from './decide';

export const metadata = { title: 'Payments' };

interface Withdrawal {
  id: number; userId: number; playerName: string | null; playerPhone: string; fullName: string; ecocashNumber: string;
  amountCents: number; sentCents?: number | null; feeCents: number; forfeitedCents: number; status: 'pending' | 'paid' | 'rejected'; adminNote: string | null; createdAt: string; decidedAt: string | null;
}
interface Deposit {
  id: number; userId: number; playerName: string | null; playerPhone: string; method: string; amountCents: number; currency?: 'USD' | 'ZWG'; chargedCents?: number; zigPerUsd?: number | null; phone: string | null; provider: string;
  status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired'; reference: string; providerStatus: string | null; error: string | null; createdAt: string;
}
type Page<T> = { data: T[]; total: number; page: number; pageSize: number };

const W_CLS = { pending: 'bg-amber-100 text-amber-800', paid: 'bg-green-100 text-green-800', rejected: 'bg-red-100 text-red-700' } as const;
const D_CLS = { pending: 'bg-blue-100 text-blue-700', paid: 'bg-green-100 text-green-800', failed: 'bg-red-100 text-red-700', cancelled: 'bg-gray-100 text-gray-700', expired: 'bg-gray-100 text-gray-700' } as const;
const METHOD: Record<string, string> = { ecocash: 'EcoCash', onemoney: 'OneMoney', innbucks: 'InnBucks', card: 'Card (ZimSwitch)' };
const local = (e164: string) => e164.replace(/^\+263/, '0');

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  // Opened from the "Withdrawals" menu item: stay on /withdrawals.
  const onWithdrawals = sp.base === 'withdrawals';
  const view = !onWithdrawals && sp.view === 'deposits' ? 'deposits' : 'withdrawals';
  const base = onWithdrawals ? '/withdrawals' : '/payments';
  const statuses = view === 'withdrawals' ? ['pending', 'paid', 'rejected', ''] : ['', 'pending', 'paid', 'failed', 'expired'];
  const fallback = view === 'withdrawals' ? 'pending' : '';
  const status = statuses.includes(sp.status ?? fallback) ? (sp.status ?? fallback) : '';
  const page = Math.max(1, Number(sp.page) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '50', ...(status && { status }) });
  const me = await apiRequest<Me>('/me');
  const writable = canWrite(me.role);
  const href = (p: Record<string, string>) => (onWithdrawals ? `/withdrawals?${new URLSearchParams(p)}` : `/payments?${new URLSearchParams({ view, ...p })}`);

  return (
    <>
      <PageHeader
        title={onWithdrawals ? 'Withdrawals' : 'Payments'}
        subtitle={onWithdrawals ? 'Players’ EcoCash withdrawal requests. Send the money, then mark it sent; or reject it and the money goes back to the player.' : 'Dischub deposits are added to balances automatically once Dischub confirms them. EcoCash withdrawals wait here for your approval.'}
      />
      <nav className="mb-3 flex gap-2" aria-label="Deposits or withdrawals">
        {(['withdrawals', 'deposits'] as const).map((v) => (
          <Link key={v} href={v === 'withdrawals' ? `${base}?view=withdrawals` : '/payments?view=deposits'} className={`rounded-lg px-4 py-2 text-sm font-bold capitalize ${v === view ? 'bg-navy-900 text-white' : 'bg-white ring-1 ring-line'}`}>
            {v}
          </Link>
        ))}
      </nav>
      <nav className="mb-4 flex flex-wrap gap-1.5" aria-label="Status">
        {statuses.map((s) => (
          <Link key={s || 'all'} href={href({ status: s })} className={`rounded-lg px-3 py-1.5 text-sm font-semibold capitalize ${s === status ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}>
            {s ? (view === 'withdrawals' && s === 'pending' ? 'Waiting for approval' : view === 'withdrawals' && s === 'paid' ? 'Sent' : s) : 'All'}
          </Link>
        ))}
      </nav>
      {view === 'withdrawals' ? <Withdrawals qs={qs} writable={writable} pageHref={(p) => href({ status, page: String(p) })} /> : <Deposits qs={qs} writable={writable} pageHref={(p) => href({ status, page: String(p) })} />}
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
                    {w.status === 'paid' && w.sentCents != null && w.sentCents < w.amountCents && (
                      <span className="block text-xs font-semibold text-green-700" data-testid="withdrawal-sent">
                        sent {formatUsd(w.sentCents)} · {formatUsd(w.amountCents - w.sentCents)} back to player
                      </span>
                    )}
                    {w.feeCents > 0 && <span className="block text-xs font-normal text-muted">fee {formatUsd(w.feeCents)} kept</span>}
                    {w.forfeitedCents > 0 && <span className="block text-xs font-normal text-muted">free-bet winnings {formatUsd(w.forfeitedCents)} taken back</span>}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${W_CLS[w.status]}`}>{w.status === 'pending' ? 'waiting' : w.status === 'paid' ? 'sent' : 'rejected'}</span>
                    {w.adminNote && <span className="mt-1 block max-w-48 text-xs text-muted">{w.adminNote}</span>}
                  </td>
                  <td className="px-4 py-2.5">{w.status === 'pending' && writable && <DecideWithdrawal id={w.id} amount={formatUsd(w.amountCents)} amountCents={w.amountCents} number={local(w.ecocashNumber)} />}</td>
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

async function Deposits({ qs, writable, pageHref }: { qs: URLSearchParams; writable: boolean; pageHref: (p: number) => string }) {
  const list = await apiRequest<Page<Deposit>>(`/payments/deposits?${qs}`);
  return (
    <>
      <Card className="overflow-x-auto">
        {list.data.length === 0 ? (
          <Empty>No deposits here.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Started</th><th className="px-4 py-2.5">Player</th><th className="px-4 py-2.5">Method</th><th className="px-4 py-2.5">Amount</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Order</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.map((d) => (
                <tr key={d.id} className="align-top">
                  <td className="px-4 py-2.5 text-xs"><LocalTime iso={d.createdAt} /></td>
                  <td className="px-4 py-2.5"><Link href={`/users/${d.userId}`} className="font-semibold text-brand-600 hover:underline">{d.playerName ?? 'Player'}</Link><span className="block text-xs text-muted">{d.playerPhone}</span></td>
                  <td className="px-4 py-2.5">{METHOD[d.method] ?? d.method}{d.phone && <span className="block font-mono text-xs text-muted">{local(d.phone)}</span>}</td>
                  <td className="px-4 py-2.5 font-bold tabular-nums">{formatUsd(d.amountCents)}{d.currency === 'ZWG' && d.chargedCents ? <span className="block text-xs font-normal text-muted">paid ZiG {(d.chargedCents / 100).toFixed(2)} at {d.zigPerUsd} per $1</span> : null}</td>
                  <td className="px-4 py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${D_CLS[d.status]}`}>{d.status}</span>
                    {d.providerStatus && <span className="block text-xs text-muted">{d.provider}: {d.providerStatus}</span>}
                    {d.error && <span className="block max-w-56 text-xs text-red-600">{d.error}</span>}
                    {(d.status === 'pending' || d.status === 'expired' || d.status === 'cancelled') && writable && d.provider === 'Dischub' && <CheckDeposit id={d.id} />}
                    {d.status !== 'paid' && writable && d.provider === 'Dischub' && <ApproveDeposit id={d.id} amount={formatUsd(d.amountCents)} />}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs">{d.reference}<span className="block text-muted">{d.provider}</span></td>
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

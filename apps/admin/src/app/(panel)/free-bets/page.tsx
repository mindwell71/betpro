import Link from 'next/link';
import { apiRequest, canWrite, type FreeBetsPage, type FreeBetStatus, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { cancelFreeBet } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export const metadata = { title: 'Free bets' };

const STATUSES: FreeBetStatus[] = ['available', 'used', 'expired', 'cancelled'];
const BADGE: Record<FreeBetStatus, string> = {
  available: 'bg-green-100 text-green-800',
  used: 'bg-blue-100 text-blue-700',
  expired: 'bg-gray-100 text-gray-600',
  cancelled: 'bg-red-100 text-red-700',
};

export default async function FreeBetsPageView({ searchParams }: { searchParams: Promise<{ status?: string; page?: string }> }) {
  const sp = await searchParams;
  const status = STATUSES.includes(sp.status as FreeBetStatus) ? (sp.status as FreeBetStatus) : undefined;
  const page = Math.max(1, Number(sp.page) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '25', ...(status ? { status } : {}) });
  const [me, list] = await Promise.all([apiRequest<Me>('/me'), apiRequest<FreeBetsPage>(`/free-bets?${qs}`)]);
  const writable = canWrite(me.role);
  const tab = (s?: FreeBetStatus) => (
    <Link key={s ?? 'all'} href={s ? `/free-bets?status=${s}` : '/free-bets'} className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${status === s ? 'bg-navy-900 text-white' : 'bg-white text-muted ring-1 ring-line'}`}>
      {s ?? 'All'}{s && list.summary[s] ? ` (${list.summary[s]!.count})` : ''}
    </Link>
  );
  return (
    <>
      <PageHeader title="Free bets" subtitle="A free bet is a stake paid by BetProStar. If it wins, the player gets all of the winnings, not the stake. If the ticket is voided, the free bet comes back." />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {STATUSES.map((s) => (
          <Card key={s} className="p-4">
            <p className="text-xs uppercase text-muted">{s}</p>
            <p className="text-xl font-bold">{list.summary[s]?.count ?? 0} · {formatUsd(list.summary[s]?.amountCents ?? 0)}</p>
          </Card>
        ))}
      </div>
      <p className="mb-4 rounded-lg bg-brand-50 px-3 py-2 text-sm">
        Free bets come only from promotions, with the same rules for every customer. Staff cannot give one to a chosen player. <Link href="/promotions" className="font-semibold text-brand-600 hover:underline">Promotions</Link>
      </p>
      <div className="mb-3 flex flex-wrap gap-2">{[undefined, ...STATUSES].map((s) => tab(s))}</div>
      <Card className="overflow-x-auto">
        {list.data.length === 0 ? (
          <Empty>No free bets.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Given</th><th className="px-4 py-2.5">Player</th><th className="px-4 py-2.5">Amount</th><th className="px-4 py-2.5">Min odds</th><th className="px-4 py-2.5">From</th><th className="px-4 py-2.5">Expires</th><th className="px-4 py-2.5 text-right">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.map((f) => (
                <tr key={f.id}>
                  <td className="px-4 py-2.5 text-xs text-muted"><LocalTime iso={f.createdAt} /></td>
                  <td className="px-4 py-2.5"><Link href={`/users/${f.userId}`} className="block font-semibold hover:underline">{f.playerName ?? '—'}</Link><span className="text-xs tabular-nums text-muted">{f.phone}</span></td>
                  <td className="px-4 py-2.5 font-semibold tabular-nums">{formatUsd(f.amountCents)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{f.minOdds.toFixed(2)}</td>
                  <td className="max-w-xs px-4 py-2.5 text-xs">{f.source}</td>
                  <td className="px-4 py-2.5 text-xs text-muted"><LocalTime iso={f.expiresAt} /></td>
                  <td className="px-4 py-2.5 text-right">
                    <span className={`mr-2 inline-block rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${BADGE[f.status]}`}>{f.status}</span>
                    {f.status === 'available' && (
                      <form action={cancelFreeBet.bind(null, f.id)} className="inline">
                        <ActionButton variant="danger" disabled={!writable}>Cancel</ActionButton>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => `/free-bets?${new URLSearchParams({ page: String(p), ...(status ? { status } : {}) })}`} />
    </>
  );
}

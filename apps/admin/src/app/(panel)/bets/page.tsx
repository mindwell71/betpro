import Link from 'next/link';
import { apiRequest, canWrite, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { VoidTicketForm } from './void-form';

export const metadata = { title: 'Bets' };

interface Ticket {
  id: number;
  userId: number;
  stakeCents: number;
  freeBetId?: number | null;
  bonusStake?: boolean;
  totalOdds: number;
  potentialPayoutCents: number;
  status: 'open' | 'won' | 'lost' | 'void' | 'cashed_out';
  payoutCents: number | null;
  grossPayoutCents: number | null;
  refundCents?: number | null;
  placedAt: string;
  voidReason: string | null;
  selections: { eventName: string; marketName: string; selectionName: string; odds: number; result: string }[];
}

const STATUS_CLS = { open: 'bg-blue-100 text-blue-700', won: 'bg-green-100 text-green-800', lost: 'bg-red-100 text-red-700', void: 'bg-gray-100 text-gray-700', cashed_out: 'bg-amber-100 text-amber-800' } as const;
const STATUSES = ['', 'open', 'won', 'lost', 'void', 'cashed_out', 'cancelled_free'];
const STATUS_LABEL: Record<string, string> = { cancelled_free: 'Cancelled free bets' };
/** The small circle for each match on a ticket. */
const LEG_CLS: Record<string, string> = {
  won: 'bg-green-600 text-white',
  lost: 'bg-red-600 text-white',
  void: 'bg-gray-300 text-gray-700',
  pending: 'bg-white ring-2 ring-gray-300',
};
const LEG_MARK: Record<string, string> = { won: '✓', lost: '✗', void: '–' };
const legSummary = (legs: { result: string }[]) => {
  const n = (r: string) => legs.filter((l) => l.result === r).length;
  const open = legs.length - n('won') - n('lost') - n('void');
  return [n('won') && `${n('won')} won`, n('lost') && `${n('lost')} lost`, open && `${open} open`, n('void') && `${n('void')} void`].filter(Boolean).join(', ');
};

export default async function BetsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const status = STATUSES.includes(sp.status ?? '') ? (sp.status ?? '') : '';
  const page = Math.max(1, Number(sp.page) || 1);
  const userId = /^\d{1,9}$/.test(sp.player ?? '') ? sp.player : undefined;
  const qs = new URLSearchParams({ page: String(page), pageSize: '25', ...(status && { status }), ...(userId && { userId }) });
  const [me, list] = await Promise.all([apiRequest<Me>('/me'), apiRequest<{ data: Ticket[]; total: number; page: number; pageSize: number }>(`/tickets?${qs}`)]);
  const writable = canWrite(me.role);
  const href = (p: number) => `/bets?${new URLSearchParams({ ...(status && { status }), ...(userId && { player: userId }), page: String(p) })}`;

  return (
    <>
      <PageHeader title="Bets" subtitle={userId ? `Tickets of player #${userId}` : 'Every ticket placed on the site. Open tickets settle automatically from official results.'} />
      <nav className="mb-4 flex flex-wrap gap-1.5" aria-label="Status">
        {STATUSES.map((s) => (
          <Link
            key={s}
            href={`/bets?${new URLSearchParams({ ...(s && { status: s }), ...(userId && { player: userId }) })}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold capitalize ${s === status ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}
          >
            {s ? (STATUS_LABEL[s] ?? s.replace('_', ' ')) : 'All'}
          </Link>
        ))}
      </nav>
      <Card className="overflow-x-auto">
        {list.data.length === 0 ? (
          <Empty>No tickets.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Ticket</th><th className="px-4 py-2.5">Matches</th><th className="px-4 py-2.5">Stake</th><th className="px-4 py-2.5">Odds</th><th className="px-4 py-2.5">Return</th><th className="px-4 py-2.5">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.map((t) => (
                <tr key={t.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-2.5">
                    <Link href={`/bets/${t.id}`} className="block font-semibold text-brand-600 hover:underline" title="Settlement history and corrections">#{t.id}</Link>
                    <Link href={`/users/${t.userId}`} className="block text-xs text-brand-600">Player #{t.userId}</Link>
                    <span className="block text-xs text-muted"><LocalTime iso={t.placedAt} /></span>
                  </td>
                  <td className="px-4 py-2.5">
                    {/* One small circle per match: green ✓ won, red ✗ lost, grey open; open the ticket for the teams. */}
                    <Link href={`/bets/${t.id}`} className="flex max-w-[11rem] flex-wrap gap-1" aria-label={`${t.selections.length} match${t.selections.length === 1 ? '' : 'es'}: ${legSummary(t.selections)}`} data-testid="ticket-legs">
                      {t.selections.map((s, i) => (
                        <span
                          key={i}
                          title={`${s.selectionName} @ ${s.odds.toFixed(2)} · ${s.eventName} · ${s.result}`}
                          className={`grid size-5 place-items-center rounded-full text-[11px] font-black leading-none ${LEG_CLS[s.result] ?? LEG_CLS.pending}`}
                        >
                          {LEG_MARK[s.result] ?? ''}
                        </span>
                      ))}
                    </Link>
                    <span className="mt-1 block text-[11px] text-muted">{t.selections.length} match{t.selections.length === 1 ? '' : 'es'}</span>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">
                    {formatUsd(t.stakeCents)}
                    {t.freeBetId ? (
                      <span data-testid="admin-free-bet" className="mt-0.5 block w-fit rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800">Free bet</span>
                    ) : t.bonusStake ? (
                      <span className="mt-0.5 block w-fit rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">Bonus</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{t.totalOdds.toFixed(2)}</td>
                  <td className="px-4 py-2.5 tabular-nums">
                    {formatUsd(t.status === 'open' ? t.potentialPayoutCents : (t.payoutCents ?? 0))}
                    {t.status === 'lost' && t.refundCents ? <span className="block text-xs font-semibold text-green-700">one-loss refund {formatUsd(t.refundCents)}</span> : null}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_CLS[t.status]}`}>{t.status === 'cashed_out' ? 'cashed out' : t.status}</span>
                    {t.voidReason && <span className="mt-1 block max-w-40 text-xs text-muted">{t.voidReason}</span>}
                    {t.status === 'open' && writable && <VoidTicketForm ticketId={t.id} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={href} />
    </>
  );
}

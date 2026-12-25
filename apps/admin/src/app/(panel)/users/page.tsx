import Link from 'next/link';
import { apiRequest, canWrite, type Me, type PlayersPage } from '@/lib/api';
import { setPlayerFrozenAction, setPlayerStatus } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { formatUsd } from '@/lib/money';

export const metadata = { title: 'Players' };

const STATUS_STYLE = {
  active: 'bg-green-100 text-green-800',
  pending: 'bg-amber-100 text-amber-800',
  suspended: 'bg-red-100 text-red-700',
  deleted: 'bg-gray-200 text-gray-700',
} as const;
const STATUS_LABEL = { active: 'Active', pending: 'Not verified', suspended: 'Suspended', deleted: 'Deleted' } as const;

export default async function PlayersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const status = ['active', 'pending', 'suspended'].includes(sp.status ?? '') ? sp.status! : '';
  const search = (sp.search ?? '').slice(0, 40);
  const page = Math.max(1, Number(sp.page) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '25', ...(status && { status }), ...(search && { search }) });
  const [me, list] = await Promise.all([apiRequest<Me>('/me'), apiRequest<PlayersPage>(`/players?${qs}`)]);
  const writable = canWrite(me.role);
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const href = (p: number) => `/users?${new URLSearchParams({ ...(status && { status }), ...(search && { search }), page: String(p) })}`;

  return (
    <>
      <PageHeader title="Players" subtitle={`${list.counts.active ?? 0} active · ${list.counts.pending ?? 0} not verified · ${list.counts.suspended ?? 0} suspended · highest balance first`} />
      {sp.deleted && <p role="status" className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">Player deleted completely, with all their records.</p>}
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <select name="status" defaultValue={status} aria-label="Status" className="rounded-lg border border-line bg-white px-3 py-2 text-sm">
          <option value="">All players</option>
          <option value="active">Active</option>
          <option value="pending">Not verified</option>
          <option value="suspended">Suspended</option>
        </select>
        <input name="search" defaultValue={search} inputMode="tel" placeholder="Search phone number" className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 text-sm" />
        <button className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Search</button>
      </form>
      <Card className="overflow-hidden">
        {list.data.length === 0 ? (
          <Empty>No players found.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-2.5">Player</th>
                  <th className="hidden px-4 py-2.5 sm:table-cell">Balance</th>
                  <th className="px-4 py-2.5">Country</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Registered</th>
                  <th className="px-4 py-2.5">Last login</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5">
                      <Link href={`/users/${p.id}`} className="block font-semibold hover:text-brand-600">{p.fullName ?? '—'}</Link>
                      <span className="block text-xs tabular-nums text-muted">{p.phone} · ID {p.id}</span>
                      <span className="block text-sm font-bold tabular-nums text-green-700 sm:hidden" data-testid="player-balance-mobile">{formatUsd(p.balanceCents ?? 0)}</span>
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-2.5 tabular-nums sm:table-cell" data-testid="player-balance">
                      <span className="block font-bold text-green-700">{formatUsd(p.balanceCents ?? 0)}</span>
                      {(p.bonusCents ?? 0) > 0 && <span className="block text-xs text-muted">+ {formatUsd(p.bonusCents ?? 0)} bonus</span>}
                    </td>
                    <td className="px-4 py-2.5">{names.of(p.countryCode) ?? p.countryCode}</td>
                    <td className="px-4 py-2.5">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[p.status]}`}>{STATUS_LABEL[p.status]}</span>
                      {p.frozenAt && p.status !== 'suspended' && <span className="ml-1 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800" title={p.frozenReason ?? undefined}>Frozen</span>}
                      {p.lockedUntil && new Date(p.lockedUntil) > new Date() && <span className="ml-1 text-xs text-red-600">locked</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5"><LocalTime iso={p.createdAt} /></td>
                    <td className="whitespace-nowrap px-4 py-2.5">{p.lastLoginAt ? <LocalTime iso={p.lastLoginAt} /> : <span className="text-muted">—</span>}</td>
                    <td className="space-x-1 whitespace-nowrap px-4 py-2.5 text-right">
                      {p.status === 'active' && (
                        <form action={setPlayerFrozenAction.bind(null, p.id, !p.frozenAt)} className="inline">
                          <ActionButton disabled={!writable} title={p.frozenAt ? 'Allow betting, withdrawals and offers again' : 'Block betting, withdrawals and offers (player can still log in)'}>
                            {p.frozenAt ? 'Unfreeze' : 'Freeze'}
                          </ActionButton>
                        </form>
                      )}
                      {me.role === 'owner' && p.status !== 'deleted' && (
                        <Link href={`/users/${p.id}#delete`} className="inline-block rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100">
                          Delete
                        </Link>
                      )}
                      {p.status !== 'pending' && p.status !== 'deleted' && (
                        <form action={setPlayerStatus.bind(null, p.id, p.status === 'active' ? 'suspended' : 'active')} className="inline">
                          <ActionButton variant={p.status === 'active' ? 'danger' : 'default'} disabled={!writable}>
                            {p.status === 'active' ? 'Suspend' : 'Reactivate'}
                          </ActionButton>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={href} />
    </>
  );
}

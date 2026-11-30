import Link from 'next/link';
import { Star } from 'lucide-react';
import { apiRequest, canWrite, type AdminEventRow, type Me, type Paged } from '@/lib/api';
import { setFeatured } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader, Pagination, StatusBadge } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export const metadata = { title: 'Matches' };

const STATUSES = ['', 'live', 'scheduled', 'finished', 'postponed', 'cancelled'];

export default async function MatchesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const status = STATUSES.includes(sp.status ?? '') ? (sp.status ?? '') : '';
  const search = (sp.search ?? '').slice(0, 80);
  const page = Math.max(1, Number(sp.page) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '25' });
  if (status) qs.set('status', status);
  if (search) qs.set('search', search);

  const [me, list] = await Promise.all([apiRequest<Me>('/me'), apiRequest<Paged<AdminEventRow>>(`/events?${qs}`)]);
  const writable = canWrite(me.role);
  const href = (p: number) => `/matches?${new URLSearchParams({ ...(status && { status }), ...(search && { search }), page: String(p) })}`;

  return (
    <>
      <PageHeader title="Matches" subtitle="Choose Top matches and manage markets. Fixtures come from the data feed." />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <select name="status" defaultValue={status} className="rounded-lg border border-line bg-white px-3 py-2 text-sm" aria-label="Status">
          {STATUSES.map((s) => <option key={s} value={s}>{s ? s[0]!.toUpperCase() + s.slice(1) : 'All statuses'}</option>)}
        </select>
        <input name="search" defaultValue={search} placeholder="Search team or league" className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 text-sm" />
        <button className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Filter</button>
      </form>

      <Card className="overflow-hidden">
        {list.data.length === 0 ? (
          <Empty>No matches found. Matches appear here once the sports data feed is connected.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-2.5">Match</th>
                  <th className="px-4 py-2.5">Kick-off</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Markets</th>
                  <th className="px-4 py-2.5 text-right">Top match</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.map((m) => (
                  <tr key={m.id} className="hover:bg-surface/60">
                    <td className="px-4 py-2.5">
                      <Link href={`/matches/${m.id}`} className="font-semibold hover:text-brand-600">
                        {m.homeName} vs {m.awayName}
                        {m.homeScore !== null && <span className="ml-1 text-muted">({m.homeScore}–{m.awayScore})</span>}
                      </Link>
                      <span className="block text-xs text-muted">{m.sportName} · {m.competitionName}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5"><LocalTime iso={m.startsAt} /></td>
                    <td className="px-4 py-2.5"><StatusBadge status={m.status} /></td>
                    <td className="px-4 py-2.5 tabular-nums">{m.openMarkets}/{m.totalMarkets} open</td>
                    <td className="px-4 py-2.5 text-right">
                      <form action={setFeatured.bind(null, m.id, !m.featured)} className="inline">
                        <ActionButton variant={m.featured ? 'primary' : 'default'} disabled={!writable} title={writable ? undefined : 'Read-only role'}>
                          <span className="flex items-center gap-1"><Star className={`size-3.5 ${m.featured ? 'fill-current' : ''}`} aria-hidden />{m.featured ? 'Featured' : 'Feature'}</span>
                        </ActionButton>
                      </form>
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

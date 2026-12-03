import { Search, Star } from 'lucide-react';
import { apiRequest, canWrite, type AdminCompetition, type Me, type Paged } from '@/lib/api';
import { setCompetitionActive, setCompetitionTop, setCompetitionTopOrder } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';

export const metadata = { title: 'Leagues' };

export default async function CompetitionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const search = (sp.search ?? '').slice(0, 80);
  const country = (sp.country ?? '').slice(0, 80);
  const top = sp.top === '1';
  const withMatches = sp.withMatches === '1';
  const page = Math.max(1, Number(sp.page) || 1);
  const filters = { ...(search && { search }), ...(country && { country }), ...(top && { top: '1' }), ...(withMatches && { withMatches: '1' }) };
  const qs = new URLSearchParams({ ...filters, page: String(page), pageSize: '50' });

  const [me, list] = await Promise.all([apiRequest<Me>('/me'), apiRequest<Paged<AdminCompetition> & { countries: string[] }>(`/competitions?${qs}`)]);
  const writable = canWrite(me.role);
  const href = (p: number) => `/competitions?${new URLSearchParams({ ...filters, page: String(p) })}`;

  return (
    <>
      <PageHeader
        title="Leagues"
        subtitle="Every country and league from the data feed (imported daily). Star a league to put its matches in Top matches on the home page; hide one to remove its matches from the website."
      />
      <form className="mb-4 flex flex-wrap items-center gap-2" role="search">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-white px-3 py-2">
          <Search className="size-4 shrink-0 text-muted" aria-hidden />
          <input name="search" type="search" defaultValue={search} placeholder="Search league or country" aria-label="Search league or country" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
        </label>
        <select name="country" defaultValue={country} aria-label="Country" className="rounded-lg border border-line bg-white px-3 py-2 text-sm">
          <option value="">All countries ({list.countries.length})</option>
          {list.countries.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="top" value="1" defaultChecked={top} /> Top leagues only</label>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="withMatches" value="1" defaultChecked={withMatches} /> With matches</label>
        <button className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Search</button>
      </form>

      <Card className="overflow-x-auto">
        {list.data.length === 0 ? (
          <Empty>{search || country || top || withMatches ? 'No leagues match these filters.' : 'No leagues yet. Press "Import now" next to Countries & leagues on the Dashboard, or wait for the daily import.'}</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2.5">League</th>
                <th className="px-4 py-2.5">Upcoming matches</th>
                <th className="px-4 py-2.5">Top league</th>
                <th className="px-4 py-2.5">Order</th>
                <th className="px-4 py-2.5">On website</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      {c.logoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={c.logoUrl} alt="" width={24} height={24} loading="lazy" className="size-6 object-contain" />
                      ) : (
                        <span className="size-6" aria-hidden />
                      )}
                      <div>
                        <span className="font-semibold">{c.name}</span>
                        <span className="flex items-center gap-1 text-xs text-muted">
                          {c.countryFlagUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={c.countryFlagUrl} alt="" width={16} height={11} loading="lazy" className="h-2.5 w-4 rounded-sm object-cover" />
                          )}
                          {c.countryName ?? 'International'}
                          {c.leagueType && ` · ${c.leagueType}`}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{c.eventCount}</td>
                  <td className="px-4 py-2.5">
                    <form action={setCompetitionTop.bind(null, c.id, !c.top)}>
                      <ActionButton variant="default" disabled={!writable}>
                        <span className="inline-flex items-center gap-1">
                          <Star className={`size-4 ${c.top ? 'fill-amber-400 text-amber-500' : 'text-muted'}`} aria-hidden />
                          {c.top ? 'Top' : 'Make top'}
                        </span>
                      </ActionButton>
                    </form>
                  </td>
                  <td className="px-4 py-2.5">
                    {c.top ? (
                      <form action={setCompetitionTopOrder.bind(null, c.id)} className="flex items-center gap-1.5">
                        <input name="topOrder" type="number" min={0} max={999} defaultValue={c.topOrder} aria-label={`Order of ${c.name}`} className="w-16 rounded-lg border border-line px-2 py-1 text-sm" disabled={!writable} />
                        <ActionButton variant="default" disabled={!writable}>Save</ActionButton>
                      </form>
                    ) : (
                      <span className="text-xs text-muted">—</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <form action={setCompetitionActive.bind(null, c.id, !c.active)} className="flex items-center gap-2">
                      <span className={`text-xs font-semibold ${c.active ? 'text-green-700' : 'text-muted'}`}>{c.active ? 'Visible' : 'Hidden'}</span>
                      <ActionButton variant={c.active ? 'danger' : 'default'} disabled={!writable}>{c.active ? 'Hide' : 'Show'}</ActionButton>
                    </form>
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

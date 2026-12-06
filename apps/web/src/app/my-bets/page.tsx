import Link from 'next/link';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { InfoPage } from '@/components/info-page';
import { TicketCard, type TicketView } from '@/components/ticket-card';
import { AutoRefresh } from '@/components/auto-refresh';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'My bets', robots: PRIVATE_PAGE };

const TABS = [
  { key: '', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
  { key: 'cashed_out', label: 'Cashed out' },
] as const;

export default async function MyBetsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const player = await getPlayer();
  if (!player) {
    return (
      <InfoPage icon="🎟️" title="Your bets live here" cta={{ href: '/login?next=/my-bets', label: 'Log in' }}>
        <p>Log in to see your open and settled bets.</p>
      </InfoPage>
    );
  }
  const sp = await searchParams;
  const status = TABS.some((t) => t.key === sp.status) ? sp.status ?? '' : '';
  const page = Math.max(1, Number(sp.page) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '20', ...(status && { status }) });
  const r = await apiCall<{ data: TicketView[]; total: number; page: number; pageSize: number }>(`/tickets?${qs}`, { token: (await getToken())! });

  return (
    <div className="space-y-3 px-4 pt-4 lg:px-0 lg:pt-0">
      <h1 className="text-xl font-bold">My bets</h1>
      <nav className="flex gap-1.5" aria-label="Filter bets">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key ? `/my-bets?status=${t.key}` : '/my-bets'}
            aria-current={t.key === status ? 'page' : undefined}
            className={`rounded-xl px-3.5 py-1.5 text-sm font-semibold ${t.key === status ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {!r.ok ? (
        <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{r.message}</p>
      ) : r.data.data.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center">
          <p className="font-semibold">No bets here yet</p>
          <p className="mt-1 text-sm text-muted">Pick some odds and place your first bet.</p>
          <Link href="/" className="mt-3 inline-block rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white">Browse matches</Link>
        </div>
      ) : (
        <>
          {/* Cash-out offers follow the odds: keep them current while open tickets are on screen. */}
          {r.data.data.some((t) => t.status === 'open') && <AutoRefresh seconds={30} />}
          {r.data.data.map((t) => <TicketCard key={t.id} t={t} canDelete />)}
          <div className="flex justify-between text-sm">
            {page > 1 ? <Link className="font-semibold text-brand-600" href={`/my-bets?${new URLSearchParams({ ...(status && { status }), page: String(page - 1) })}`}>Previous</Link> : <span />}
            {page * r.data.pageSize < r.data.total && <Link className="font-semibold text-brand-600" href={`/my-bets?${new URLSearchParams({ ...(status && { status }), page: String(page + 1) })}`}>Next</Link>}
          </div>
        </>
      )}
    </div>
  );
}

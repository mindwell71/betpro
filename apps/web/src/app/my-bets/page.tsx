import Link from 'next/link';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { LoadBooking } from '@/components/bet-slip/booking';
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
  { key: 'cancelled_free', label: 'Cancelled free bets' },
  { key: 'casino', label: 'Casino' },
] as const;

interface CasinoRound { round: string; game: string; stakeCents: number; winCents: number; refundCents: number; netCents: number; result: 'won' | 'lost' | 'refunded' | 'refused'; at: string }
const RESULT: Record<CasinoRound['result'], { label: string; cls: string }> = {
  won: { label: 'Won', cls: 'bg-green-100 text-green-800' },
  lost: { label: 'Lost', cls: 'bg-red-50 text-red-700' },
  refunded: { label: 'Refunded', cls: 'bg-gray-100 text-gray-700' },
  refused: { label: 'Refused', cls: 'bg-amber-100 text-amber-800' },
};
const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function CasinoBets({ page }: { page: number }) {
  const r = await apiCall<{ data: CasinoRound[]; total: number; pageSize: number }>(`/casino/history?page=${page}&pageSize=30`, { token: (await getToken())! });
  if (!r.ok) return <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{r.message}</p>;
  if (r.data.data.length === 0)
    return (
      <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center">
        <p className="font-semibold">No casino bets yet</p>
        <Link href="/casino" className="mt-3 inline-block rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white">Go to Casino</Link>
      </div>
    );
  return (
    <>
      <ul aria-label="Casino bets" className="divide-y divide-line overflow-hidden rounded-2xl bg-white ring-1 ring-line">
        {r.data.data.map((b) => (
          <li key={b.round} data-testid="casino-bet" className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{b.game}</p>
              <p className="text-xs text-muted">
                {new Date(b.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · Stake {usd(b.stakeCents)}
                {b.winCents > 0 && <> · Won {usd(b.winCents)}</>}
                {b.refundCents > 0 && <> · Refunded {usd(b.refundCents)}</>}
              </p>
            </div>
            <div className="text-right">
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${RESULT[b.result].cls}`}>{RESULT[b.result].label}</span>
              {b.result !== 'refused' && (
                <p className={`mt-1 text-sm font-black tabular-nums ${b.netCents > 0 ? 'text-green-700' : b.netCents < 0 ? 'text-red-600' : 'text-muted'}`}>
                  {b.netCents > 0 ? '+' : b.netCents < 0 ? '−' : ''}
                  {usd(Math.abs(b.netCents))}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="flex justify-between text-sm">
        {page > 1 ? <Link className="font-semibold text-brand-600" href={`/my-bets?status=casino&page=${page - 1}`}>Previous</Link> : <span />}
        {page * r.data.pageSize < r.data.total && <Link className="font-semibold text-brand-600" href={`/my-bets?status=casino&page=${page + 1}`}>Next</Link>}
      </div>
    </>
  );
}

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
  if (status === 'casino')
    return (
      <div className="space-y-3 px-4 pt-4 lg:px-0 lg:pt-0">
        <h1 className="text-xl font-bold">My bets</h1>
        <Tabs status={status} />
        <CasinoBets page={page} />
      </div>
    );
  const qs = new URLSearchParams({ page: String(page), pageSize: '20', ...(status && { status }) });
  const r = await apiCall<{ data: TicketView[]; total: number; page: number; pageSize: number }>(`/tickets?${qs}`, { token: (await getToken())! });

  return (
    <div className="space-y-3 px-4 pt-4 lg:px-0 lg:pt-0">
      <h1 className="text-xl font-bold">My bets</h1>
      <Tabs status={status} />
      <div className="rounded-2xl border border-line bg-white px-4 pb-3 [&>form]:mt-2 [&>form]:max-w-md">
        <LoadBooking />
      </div>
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

function Tabs({ status }: { status: string }) {
  return (
    <nav className="flex gap-1.5 overflow-x-auto" aria-label="Filter bets">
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
  );
}

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Star } from 'lucide-react';
import { apiRequest, ApiError, canWrite, type AdminEventDetail, type Me } from '@/lib/api';
import { setFeatured, setMarketOpen } from '../../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, PageHeader, StatusBadge } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export const metadata = { title: 'Match' };

export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  let ev: AdminEventDetail;
  try {
    ev = await apiRequest<AdminEventDetail>(`/events/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const me = await apiRequest<Me>('/me');
  const writable = canWrite(me.role);

  return (
    <>
      <Link href="/matches" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-ink"><ChevronLeft className="size-4" /> Matches</Link>
      <PageHeader title={`${ev.homeName} vs ${ev.awayName}`} subtitle={`${ev.sportName} · ${ev.countryName ? `${ev.countryName} · ` : ''}${ev.competitionName}`}>
        <form action={setFeatured.bind(null, ev.id, !ev.featured)}>
          <ActionButton variant={ev.featured ? 'primary' : 'default'} disabled={!writable}>
            <span className="flex items-center gap-1"><Star className={`size-3.5 ${ev.featured ? 'fill-current' : ''}`} />{ev.featured ? 'Top match — remove' : 'Make top match'}</span>
          </ActionButton>
        </form>
      </PageHeader>

      <Card className="mb-4 grid grid-cols-2 gap-4 p-4 text-sm sm:grid-cols-4">
        <div><p className="text-xs text-muted">Kick-off</p><p className="font-semibold"><LocalTime iso={ev.startsAt} /></p></div>
        <div><p className="text-xs text-muted">Status</p><StatusBadge status={ev.status} /></div>
        <div><p className="text-xs text-muted">Score</p><p className="font-semibold">{ev.homeScore !== null ? `${ev.homeScore} – ${ev.awayScore}` : '—'}</p></div>
        <div><p className="text-xs text-muted">Source</p><p className="font-semibold">{ev.provider ?? 'manual'}{ev.externalId ? ` #${ev.externalId}` : ''}</p></div>
      </Card>

      <h2 className="mb-2 font-bold">Markets</h2>
      <p className="mb-3 text-sm text-muted">Suspend a market to stop players betting on it. Odds are updated by the data feed.</p>
      <div className="space-y-3">
        {ev.markets.length === 0 && <Card className="p-4 text-sm text-muted">No markets for this match yet.</Card>}
        {ev.markets.map((m) => (
          <Card key={m.id} className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{m.name}</span>
              {m.isMain && <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-brand-700">Main</span>}
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${m.open ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'}`}>{m.open ? 'Open' : 'Suspended'}</span>
              <form action={setMarketOpen.bind(null, m.id, !m.open)} className="ml-auto">
                <ActionButton variant={m.open ? 'danger' : 'default'} disabled={!writable}>{m.open ? 'Suspend' : 'Reopen'}</ActionButton>
              </form>
            </div>
            {m.selections.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {m.selections.map((s) => (
                  <span key={s.id} className="rounded-lg bg-surface px-3 py-1.5 text-sm">
                    <span className="text-muted">{s.label}</span> <span className="font-bold tabular-nums">{s.odds.toFixed(2)}</span>
                  </span>
                ))}
              </div>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}

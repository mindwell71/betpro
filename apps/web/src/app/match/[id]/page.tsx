import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Lock } from 'lucide-react';
import { getMatch } from '@/lib/api';
import { sportEmoji } from '@/lib/sports';
import { AutoRefresh } from '@/components/auto-refresh';
import { KickoffTime } from '@/components/kickoff-time';
import { OddsButton } from '@/components/odds-button';
import { TeamBadge } from '@/components/team-badge';
import { toSlip } from '@/components/match-card';
import { CombinedButton } from '@/components/combined-builder';

export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const r = await getMatch(Number(id));
  if (!r.ok) {
    if (r.notFound) notFound();
    return <p role="alert" className="m-4 rounded-2xl bg-red-50 p-4 text-sm text-red-700">{r.error}</p>;
  }
  const m = r.data;
  const live = m.status === 'live';
  return (
    <div className="space-y-3 px-4 pt-3 lg:px-0 lg:pt-0">
      {/* Live: refresh every few seconds so padlocks lift and decided markets disappear by themselves. */}
      {live && <AutoRefresh seconds={5} />}
      <Link href={live ? '/live' : '/'} className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink">
        <ChevronLeft className="size-4" aria-hidden /> Back
      </Link>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-line" aria-label="Match">
        <p className="flex items-center justify-between gap-2 text-xs text-muted">
          <span className="truncate">
            <span aria-hidden>{sportEmoji(m.sport.icon)}</span> {m.competition.countryName ? `${m.competition.countryName} · ` : ''}
            {m.competition.name}
          </span>
          {live ? (
            <span className="flex shrink-0 items-center gap-1.5 font-bold text-red-600">
              <span className="size-2 animate-pulse rounded-full bg-red-500" aria-hidden /> LIVE{m.minute ? ` ${m.minute}'` : ''}
            </span>
          ) : (
            <KickoffTime iso={m.startsAt} className="shrink-0 font-semibold" />
          )}
        </p>
        <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <TeamBadge name={m.home.name} logoUrl={m.home.logoUrl} size={44} />
            <h1 className="text-sm font-bold leading-tight">{m.home.name}</h1>
          </div>
          <span className="text-2xl font-black tabular-nums" aria-label={m.score ? `Score ${m.score.home} to ${m.score.away}` : 'versus'}>
            {m.score ? `${m.score.home} : ${m.score.away}` : 'vs'}
          </span>
          <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <TeamBadge name={m.away.name} logoUrl={m.away.logoUrl} size={44} />
            <p className="text-sm font-bold leading-tight">{m.away.name}</p>
          </div>
        </div>
      </section>

      {m.locked && (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
          <Lock className="size-4" aria-hidden /> Prices are locked for a moment. They unlock automatically.
        </p>
      )}

      {m.status === 'scheduled' && m.markets.length > 1 && (
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-white px-3 py-2 ring-1 ring-line">
          <p className="text-sm text-muted">Pick one option per match, or combine markets from this match into one bet.</p>
          <CombinedButton matchId={m.id} home={m.home.name} away={m.away.name} markets={m.markets} size="md" />
        </div>
      )}

      {m.markets.length === 0 ? (
        <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">No markets are open for this match right now.</p>
      ) : (
        m.markets.map((market) => (
          <section key={market.id} className="rounded-2xl bg-white p-3 ring-1 ring-line" aria-label={market.name}>
            <h2 className="mb-2 text-sm font-bold">{market.name}</h2>
            <div className={`grid gap-1.5 ${market.selections.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
              {toSlip(m, market).map((s) => (
                <OddsButton key={s.selection.selectionId} selection={s.selection} locked={s.locked} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

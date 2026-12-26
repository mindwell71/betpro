import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiRequest, canWrite, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { LocalTime } from '@/components/local-time';
import { CorrectForm } from './correct-form';

export const metadata = { title: 'Ticket' };

interface HistoryRow {
  id: number;
  result: string;
  previousResult: string | null;
  source: string;
  reason: string | null;
  data: Record<string, unknown> | null;
  adminEmail: string | null;
  createdAt: string;
}
interface Leg {
  id: number;
  eventId: number;
  eventName: string;
  marketName: string;
  selectionName: string;
  odds: number;
  result: string;
  voidReason: string | null;
  comboGroup: number | null;
  startsAt: string;
  eventStatus: 'scheduled' | 'live' | 'finished' | 'postponed' | 'cancelled';
  providerStatus: string | null;
  minute: number | null;
  homeScore: number | null;
  awayScore: number | null;
  halftimeHomeScore: number | null;
  halftimeAwayScore: number | null;
  competitionName: string;
  countryName: string | null;
  history: HistoryRow[];
}
interface Review {
  ticket: {
    id: number;
    userId: number;
    playerPhone: string | null;
    playerName: string | null;
    status: 'open' | 'won' | 'lost' | 'void' | 'cashed_out';
    stakeCents: number;
    totalOdds: number;
    potentialPayoutCents: number;
    payoutCents: number | null;
    refundCents: number | null;
    postponedDeductionCents: number | null;
    voidReason: string | null;
    placedAt: string;
    settledAt: string | null;
    settlementVersion: number;
    bonusStake: boolean;
    freeBetId: number | null;
  };
  selections: Leg[];
}

const RESULT: Record<string, string> = { pending: 'pending', won: 'won', lost: 'lost', void: 'void', half_won: 'half won', half_lost: 'half lost' };
const HIST: Record<string, string> = { pending: 'Pending', won: 'Won', lost: 'Lost', void: 'Void', half_won: 'Half won', half_lost: 'Half lost' };
const PILL: Record<string, string> = {
  won: 'border-green-500/60 bg-green-500/15 text-green-700',
  half_won: 'border-green-500/60 bg-green-500/15 text-green-700',
  lost: 'border-red-500/60 bg-red-500/15 text-red-600',
  half_lost: 'border-orange-500/60 bg-orange-500/15 text-orange-700',
  void: 'border-gray-400/60 bg-gray-400/15 text-gray-600',
  pending: 'border-amber-500/70 bg-amber-400/15 text-amber-700',
};
const DOT: Record<string, string> = {
  won: 'bg-green-500',
  half_won: 'bg-green-500',
  lost: 'bg-red-500',
  half_lost: 'bg-orange-500',
  void: 'bg-gray-400',
  pending: 'border-2 border-amber-500 bg-transparent',
};
const STATUS: Record<Review['ticket']['status'], { label: string; cls: string }> = {
  open: { label: 'open', cls: 'bg-sky-400/20 text-sky-100' },
  won: { label: 'won', cls: 'bg-green-400/25 text-green-100' },
  lost: { label: 'lost', cls: 'bg-red-500/25 text-red-100' },
  void: { label: 'void', cls: 'bg-white/15 text-white' },
  cashed_out: { label: 'cashed out', cls: 'bg-amber-400/25 text-amber-100' },
};
const SOURCE: Record<string, string> = {
  score: 'Official score',
  statistics: 'Final match statistics',
  staff: 'Staff result',
  match_rule: 'Match rule (cancelled / not started)',
  correction: 'Correction by staff',
  feed_correction: 'Official result corrected (automatic)',
};

/** Data the decision used, in one short line. */
function dataLine(d: Record<string, unknown> | null): string {
  if (!d) return '';
  const parts: string[] = [];
  if (d.score) parts.push(`FT ${String(d.score)}`);
  if (d.halfTime) parts.push(`HT ${String(d.halfTime)}`);
  if (Array.isArray(d.statistics)) parts.push((d.statistics as { type: string; home: string; away: string }[]).map((s) => `${s.type} ${s.home}-${s.away}`).join(', '));
  if (d.bonusAccountToCheck) parts.push('bonus account to check by hand');
  return parts.join(' · ');
}

/** The match's state in a few letters: FT, LIVE 67', PST… */
function matchState(l: Leg): { text: string; live: boolean } {
  if (l.eventStatus === 'live') return { text: l.minute ? `LIVE ${l.minute}'` : 'LIVE', live: true };
  if (l.eventStatus === 'finished') return { text: l.providerStatus && l.providerStatus !== 'FT' ? l.providerStatus : 'FT', live: false };
  if (l.eventStatus === 'postponed') return { text: 'PST', live: false };
  if (l.eventStatus === 'cancelled') return { text: 'CANC', live: false };
  return { text: '', live: false };
}

/** What the company makes on this ticket (negative = paid more than it took). */
function house(t: Review['ticket']): { cents: number; label: string } {
  const stakeIn = t.freeBetId || t.bonusStake ? 0 : t.stakeCents; // a free bet or bonus stake brought no money in
  if (t.status === 'open') return { cents: stakeIn - t.potentialPayoutCents, label: 'House if it wins' };
  if (t.status === 'void') return { cents: 0, label: 'House' };
  return { cents: stakeIn - (t.payoutCents ?? 0) - (t.refundCents ?? 0), label: 'House' };
}

/** One ticket, as staff see it: the money, every selection with its match, and each settlement decision. */
export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const ticketId = Number((await params).id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) notFound();
  const [me, r] = await Promise.all([apiRequest<Me>('/me'), apiRequest<Review>(`/tickets/${ticketId}/settlement`).catch(() => null)]);
  if (!r)
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-line bg-white p-6 text-center" role="alert">
        <p className="text-lg font-bold">No ticket #{ticketId}</p>
        <p className="mt-1 text-sm text-muted">Check the number and try again.</p>
        <Link href="/" className="mt-3 inline-block font-semibold text-brand-600 underline">Back to the Dashboard</Link>
      </div>
    );
  const writable = canWrite(me.role);
  const t = r.ticket;
  const legs = r.selections;
  const groups = new Set(legs.map((l) => (l.comboGroup === null ? `s${l.id}` : `c${l.comboGroup}`))).size;
  const kind = groups > 1 ? 'Multiple' : legs.some((l) => l.comboGroup !== null) ? 'COMBINED' : 'Single';
  const tally = (k: string[]) => legs.filter((l) => k.includes(l.result)).length;
  const won = tally(['won', 'half_won']);
  const lost = tally(['lost', 'half_lost']);
  const voided = tally(['void']);
  const pending = tally(['pending']);
  const h = house(t);
  const st = STATUS[t.status];
  const big = t.status === 'open' ? t.potentialPayoutCents : t.status === 'lost' ? (t.refundCents ?? 0) : (t.payoutCents ?? 0);
  const bigLabel = t.status === 'open' ? 'Potential return' : t.status === 'cashed_out' ? 'Cashed out' : t.status === 'void' ? 'Stake returned' : t.status === 'lost' && t.refundCents ? 'Refund paid' : 'Paid to player';

  return (
    <div className="mx-auto max-w-3xl">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black">Ticket #{t.id}</h1>
          <p className="text-sm text-muted">
            {kind} · {legs.length} selection{legs.length === 1 ? '' : 's'} · placed <LocalTime iso={t.placedAt} />
            {t.settledAt && <> · settled <LocalTime iso={t.settledAt} /></>}
          </p>
        </div>
        <Link href="/bets" aria-label="Close" className="rounded-full px-3 py-1 text-2xl leading-none text-muted hover:bg-surface">
          ×
        </Link>
      </header>

      <section aria-label="Ticket summary" className="rounded-2xl bg-gradient-to-br from-brand-600 to-[#0b2a7a] p-5 text-white shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span data-testid="ticket-status" className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${st.cls}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden /> {st.label}
            </span>
            <p data-testid="ticket-big" className="mt-2 text-4xl font-black tabular-nums">{formatUsd(big)}</p>
          </div>
          <p className="text-right text-sm text-white/80">{bigLabel}</p>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3 border-t border-white/15 pt-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-white/70">{t.freeBetId ? 'Free bet stake' : t.bonusStake ? 'Bonus stake' : 'Stake'}</p>
            <p className="text-lg font-black tabular-nums">{formatUsd(t.stakeCents)}</p>
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-white/70">Odds</p>
            <p className="text-lg font-black tabular-nums">{t.totalOdds.toFixed(2)}</p>
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-white/70">{h.label}</p>
            <p data-testid="ticket-house" className={`text-lg font-black tabular-nums ${h.cents >= 0 ? 'text-green-300' : 'text-red-300'}`}>
              {h.cents < 0 ? '−' : ''}{formatUsd(Math.abs(h.cents))}
            </p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
          {t.freeBetId && <span className="rounded-full bg-green-600 px-2 py-0.5 font-bold">🎁 Free bet #{t.freeBetId}</span>}
          {t.bonusStake && <span className="rounded-full bg-amber-500 px-2 py-0.5 font-bold">Bonus ticket</span>}
          {t.status === 'open' && <span className="rounded-full bg-white/15 px-2 py-0.5 font-bold">Potential profit {formatUsd(t.potentialPayoutCents - (t.freeBetId || t.bonusStake ? 0 : t.stakeCents))}</span>}
          {t.postponedDeductionCents ? <span className="rounded-full bg-white/15 px-2 py-0.5 font-bold">Postponement deduction {formatUsd(t.postponedDeductionCents)}</span> : null}
          {t.settlementVersion > 0 && <span className="rounded-full bg-white/15 px-2 py-0.5 font-bold">Corrected {t.settlementVersion}×</span>}
          {t.voidReason && <span className="rounded-full bg-white/15 px-2 py-0.5 font-bold">{t.voidReason}</span>}
        </div>
        <p className="mt-3 text-sm text-white/85">
          Player:{' '}
          <Link href={`/users/${t.userId}`} className="font-bold text-white underline">
            {t.playerName ? `${t.playerName} · ` : ''}{t.playerPhone ?? `#${t.userId}`}
          </Link>
        </p>
      </section>

      <section aria-label="Selections progress" className="mt-4">
        <div className="flex h-2 overflow-hidden rounded-full bg-surface" aria-hidden>
          <span className="bg-green-500" style={{ width: `${(won / legs.length) * 100}%` }} />
          <span className="bg-red-500" style={{ width: `${(lost / legs.length) * 100}%` }} />
          <span className="bg-gray-400" style={{ width: `${(voided / legs.length) * 100}%` }} />
        </div>
        <p data-testid="ticket-tally" className="mt-1.5 text-xs font-bold text-muted">
          <span className="text-green-700">{won} won</span> · <span className="text-red-600">{lost} lost</span> · <span className="text-amber-700">{pending} pending</span>
          {voided > 0 && <> · {voided} void</>}
        </p>
      </section>

      <h2 className="mb-2 mt-5 text-xs font-black uppercase tracking-wide text-muted">Selections</h2>
      <ol className="space-y-2.5">
        {legs.map((l, i) => {
          const m = matchState(l);
          const score = l.homeScore !== null && l.awayScore !== null && l.eventStatus !== 'scheduled' ? `${l.homeScore}–${l.awayScore}` : null;
          const ht = l.halftimeHomeScore !== null && l.halftimeAwayScore !== null ? `HT ${l.halftimeHomeScore}–${l.halftimeAwayScore}` : null;
          return (
            <li key={l.id} data-testid="ticket-leg" className="rounded-2xl border border-line bg-white p-4 shadow-sm dark:bg-surface">
              <div className="flex items-start gap-3">
                <span className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${DOT[l.result] ?? DOT.pending}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="font-black">
                    {l.eventName}
                    {score && <span className={`ml-2 text-sm font-bold tabular-nums ${m.live ? 'text-red-600' : 'text-muted'}`}>{score}</span>}
                  </p>
                  <p className="text-sm">
                    <span className="text-muted">{l.marketName}:</span> <span className="font-bold">{l.selectionName}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    Leg {i + 1} · kick-off <LocalTime iso={l.startsAt} />
                    {m.text && <> · <span className={m.live ? 'font-bold text-red-600' : 'font-bold'}>{m.text}</span></>}
                    {ht && <> · {ht}</>}
                  </p>
                  <p className="text-xs text-muted">
                    {l.countryName ? `${l.countryName} · ` : ''}{l.competitionName}
                    {l.comboGroup !== null && <> · <span className="font-bold text-brand-600">COMBINED {l.comboGroup + 1}</span></>}
                  </p>
                  {l.voidReason && <p className="text-xs text-muted">{l.voidReason}</p>}
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-black tabular-nums tracking-wider">{l.odds.toFixed(2)}</p>
                  <span data-testid="leg-result" className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[11px] font-bold ${PILL[l.result] ?? PILL.pending}`}>
                    {RESULT[l.result] ?? l.result}
                  </span>
                </div>
              </div>
              <details className="mt-3 border-t border-line pt-2">
                <summary className="cursor-pointer text-xs font-bold text-brand-600">
                  Settlement history ({l.history.length}){writable && t.status !== 'cashed_out' ? ' · correct result' : ''}
                </summary>
                {l.history.length === 0 ? (
                  <p className="mt-1 text-sm text-muted">Not settled yet: waiting for verified data or a staff result.</p>
                ) : (
                  <ol className="mt-1 space-y-1 text-sm">
                    {l.history.map((hr) => (
                      <li key={hr.id} className="rounded-lg border border-line px-3 py-2">
                        <span className="font-semibold">{hr.previousResult ? `${HIST[hr.previousResult]} → ` : ''}{HIST[hr.result] ?? hr.result}</span> · {SOURCE[hr.source] ?? hr.source}
                        {hr.adminEmail && <> · by {hr.adminEmail}</>} · <LocalTime iso={hr.createdAt} />
                        {hr.reason && <span className="block text-xs">{hr.reason}</span>}
                        {dataLine(hr.data) && <span className="block text-xs text-muted">{dataLine(hr.data)}</span>}
                      </li>
                    ))}
                  </ol>
                )}
                {t.status !== 'cashed_out' && <CorrectForm ticketId={t.id} selectionId={l.id} current={l.result} disabled={!writable} />}
              </details>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

import { ThumbsDown, ThumbsUp, Clock, Ban, Radio } from 'lucide-react';
import { formatUsd } from '@betpro/shared';
import { CashoutButton } from './cashout-button';
import { TicketBarcode } from './ticket-barcode';
import { CopyTeams, DeleteTicketButton } from './ticket-actions';
import { oddsRing } from '@/components/odds-ring';
import { betLine, kickoff, shortWhen, teamsLine } from '@/lib/pick-format';

export interface TicketView {
  id: number;
  stakeCents: number;
  totalOdds: number;
  potentialPayoutCents: number;
  /** Set when a free bet paid the stake. */
  freeBetId?: number | null;
  /** The stake came from the bonus account. */
  bonusStake?: boolean;
  status: 'open' | 'won' | 'lost' | 'void' | 'cashed_out';
  /** Open tickets: the current cash-out offer, or why there is none. */
  cashout?: { available: true; amountCents: number } | { available: false; reason: string };
  payoutCents: number | null;
  grossPayoutCents?: number | null;
  placedAt: string;
  settledAt: string | null;
  voidReason?: string | null;
  /** One losing match refund paid on a lost ticket. */
  refundCents?: number | null;
  /** Postponement rule: taken off the winnings because a match on the ticket did not start in time. */
  postponedDeductionCents?: number | null;
  selections: {
    eventName: string;
    marketName: string;
    selectionName: string;
    odds: number;
    result: 'pending' | 'won' | 'lost' | 'void' | 'half_won' | 'half_lost';
    voidReason?: string | null;
    startsAt: string;
    eventStatus: string;
    homeScore: number | null;
    awayScore: number | null;
    halftimeHomeScore?: number | null;
    halftimeAwayScore?: number | null;
    regulationHomeScore?: number | null;
    regulationAwayScore?: number | null;
    minute?: number | null;
    competitionName?: string;
    countryName?: string | null;
    marketKey?: string;
    label?: string;
    /** COMBINED picks share a group number and the combined price. */
    comboGroup?: number | null;
    comboOdds?: number | null;
  }[];
}
type Leg = TicketView['selections'][number];

const teams = (l: Leg) => teamsLine(l.eventName);
const league = (l: Leg) => [l.countryName, l.competitionName].filter(Boolean).join(' - ');

/** HT: 1-0 FT: 1-1 (or LIVE 63' · 1-0 while playing). */
function scoreLine(l: Leg): string | null {
  const ht = l.halftimeHomeScore != null && l.halftimeAwayScore != null ? `HT: ${l.halftimeHomeScore}-${l.halftimeAwayScore}` : null;
  if (l.eventStatus === 'live') return [`LIVE${l.minute ? ` ${l.minute}'` : ''}${l.homeScore != null && l.awayScore != null ? ` · ${l.homeScore}-${l.awayScore}` : ''}`, ht].filter(Boolean).join('  ');
  const ftHome = l.regulationHomeScore ?? (l.eventStatus === 'finished' ? l.homeScore : null);
  const ftAway = l.regulationAwayScore ?? (l.eventStatus === 'finished' ? l.awayScore : null);
  const ft = ftHome != null && ftAway != null ? `FT: ${ftHome}-${ftAway}` : null;
  return ht || ft ? [ht, ft].filter(Boolean).join(' ') : null;
}

/** The corner badge: WON / LOST with a thumb, OPEN, VOID or LIVE. */
function Badge({ result, live }: { result: Leg['result']; live: boolean }) {
  const cfg =
    result === 'won'
      ? { text: 'Won', cls: 'bg-green-700', Icon: ThumbsUp }
      : result === 'lost'
        ? { text: 'Lost', cls: 'bg-red-600', Icon: ThumbsDown }
        : result === 'void'
          ? { text: 'Void', cls: 'bg-gray-500', Icon: Ban }
          : result === 'half_won'
            ? { text: 'Half won', cls: 'bg-green-600', Icon: ThumbsUp }
            : result === 'half_lost'
              ? { text: 'Half lost', cls: 'bg-orange-600', Icon: ThumbsDown }
          : live
            ? { text: 'Live', cls: 'bg-red-500', Icon: Radio }
            : { text: 'Open', cls: 'bg-brand-600', Icon: Clock };
  return (
    <span className={`absolute right-0 top-0 flex items-center gap-1.5 rounded-bl-xl rounded-tr-xl px-3 py-1.5 text-xs font-black uppercase tracking-wide text-white ${cfg.cls}`}>
      <cfg.Icon className="size-4 fill-white/90" aria-hidden /> {cfg.text}
    </span>
  );
}

const comboResult = (legs: Leg[]): Leg['result'] =>
  legs.some((l) => l.result === 'lost') ? 'lost' : legs.some((l) => l.result === 'pending') ? 'pending' : legs.some((l) => l.result === 'void') ? 'void' : 'won';

/** Normal selections one by one; the picks of each COMBINED selection together. */
function groups(legs: Leg[]): { combo: number | null; legs: Leg[] }[] {
  const out: { combo: number | null; legs: Leg[] }[] = [];
  for (const l of legs) {
    const g = l.comboGroup ?? null;
    const existing = g === null ? null : out.find((x) => x.combo === g);
    if (existing) existing.legs.push(l);
    else out.push({ combo: g, legs: [l] });
  }
  return out;
}

const RESULT_TEXT: Record<Leg['result'], string> = { pending: 'Open', won: 'Won', lost: 'Lost', void: 'Void', half_won: 'Half won', half_lost: 'Half lost' };
const STATUS = {
  open: { label: 'Open', cls: 'bg-blue-100 text-blue-700' },
  won: { label: 'Won', cls: 'bg-green-100 text-green-800' },
  lost: { label: 'Lost', cls: 'bg-red-100 text-red-700' },
  void: { label: 'Void · refunded', cls: 'bg-gray-100 text-gray-700' },
  cashed_out: { label: 'Cashed out', cls: 'bg-amber-100 text-amber-800' },
} as const;

/** `canDelete`: the player's own My bets (settled tickets get a Delete button). */
export function TicketCard({ t, canDelete = false }: { t: TicketView; canDelete?: boolean }) {
  // Free-bet / bonus tickets cancelled by a withdrawal: nothing is refunded.
  const cancelledFree = t.status === 'void' && /^Cancelled: withdrawal/.test(t.voidReason ?? '');
  const s = cancelledFree ? { label: 'Cancelled (withdrawal)', cls: 'bg-red-50 text-red-700' } : STATUS[t.status];
  const gs = groups(t.selections);
  const settled = t.status !== 'open';
  const refund = t.status === 'lost' && t.refundCents ? t.refundCents : 0;
  return (
    <article className="overflow-hidden rounded-2xl bg-white ring-1 ring-line" aria-label={`Ticket ${t.id}`}>
      <header className="flex items-center justify-between gap-2 px-4 pb-1 pt-3">
        <p className="text-sm font-bold">
          Ticket #{t.id} <span className="font-normal text-muted">· {gs.length > 1 ? `Multiple (${gs.length})` : gs[0]?.combo ? 'COMBINED' : 'Single'}</span>
          {t.freeBetId ? (
            <span data-testid="ticket-free-bet" className="ml-1.5 inline-block rounded-full bg-go-600 px-2 py-0.5 text-[11px] font-black uppercase text-white">🎁 Free bet</span>
          ) : t.bonusStake ? (
            <span className="ml-1.5 inline-block rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-black uppercase text-white">Bonus</span>
          ) : null}
        </p>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${s.cls}`}>{s.label}</span>
      </header>

      <ol className="space-y-2.5 p-3">
        {gs.map((g, n) => {
          const first = g.legs[0]!;
          const live = first.eventStatus === 'live';
          const score = scoreLine(first);
          if (g.combo) {
            const result = comboResult(g.legs);
            return (
              <li key={`c${g.combo}`} className="relative rounded-xl bg-gray-200 px-4 py-3.5 text-[15px] leading-snug text-navy-900" aria-label={`COMBINED, ${g.legs.length} Selections`}>
                <Badge result={result} live={live} />
                <p className="pr-28"><b>{n + 1}.</b> {kickoff(first.startsAt)}</p>
                {league(first) && <p className="mt-2">{league(first)}</p>}
                <p>{teams(first)}<CopyTeams text={teams(first)} /></p>
                <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-muted">COMBINED · {g.legs.length} Selections</p>
                <div className="flex items-start justify-between gap-3">
                  <ul className="min-w-0">
                    {g.legs.map((l, j) => (
                      <li key={j} className="flex items-center gap-1.5">
                        <span className={`size-2 shrink-0 rounded-full ${l.result === 'won' || l.result === 'half_won' ? 'bg-green-600' : l.result === 'lost' ? 'bg-red-600' : l.result === 'half_lost' ? 'bg-orange-600' : 'bg-brand-600'}`} aria-hidden />
                        <span className="font-bold">{betLine(l)}</span>
                        <span className="sr-only">{RESULT_TEXT[l.result]}</span>
                      </li>
                    ))}
                  </ul>
                  <span className={oddsRing(false, 'sm')}>{(first.comboOdds ?? 0).toFixed(2)}</span>
                </div>
                {score && <p className="mt-1">{score}</p>}
                {first.voidReason && <p className="mt-1 text-sm font-semibold text-amber-700">{first.voidReason}</p>}
              </li>
            );
          }
          return (
            <li key={n} className="relative rounded-xl bg-gray-200 px-4 py-3.5 text-[15px] leading-snug text-navy-900">
              <Badge result={first.result} live={live} />
              <p className="pr-28"><b>{n + 1}.</b> {kickoff(first.startsAt)}</p>
              {league(first) && <p className="mt-2">{league(first)}</p>}
              <p>{teams(first)}<CopyTeams text={teams(first)} /></p>
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 font-bold">{betLine(first)}</p>
                <span className={oddsRing(false, 'sm')}>{first.odds.toFixed(2)}</span>
              </div>
              {score && <p>{score}</p>}
              {first.voidReason && <p className="mt-1 text-sm font-semibold text-amber-700">{first.voidReason}</p>}
            </li>
          );
        })}
      </ol>

      <footer className="mx-3 border-t border-dashed border-gray-300 pt-3">
        <div className="grid grid-cols-3 gap-2 px-1">
          <div><p className="text-muted">{t.freeBetId ? 'Free bet stake' : t.bonusStake ? 'Bonus stake' : 'Stake'}</p><p className="text-lg font-bold tabular-nums">{formatUsd(t.stakeCents)}</p></div>
          <div className="text-center"><p className="text-muted">Total odds</p><p className={`${oddsRing(false, 'lg')} mt-0.5 text-lg tracking-wider`}>{t.totalOdds.toFixed(2)}</p></div>
          <div className="text-right">
            <p className="text-muted">{t.status === 'open' ? 'Potential return' : t.status === 'cashed_out' ? 'Cashed out' : t.status === 'void' ? 'Refunded' : refund ? 'Refund' : 'Return'}</p>
            <p className={`text-lg font-bold tabular-nums ${t.status === 'won' || refund ? 'text-green-700' : ''}`}>{formatUsd(t.status === 'open' ? t.potentialPayoutCents : refund ? refund : (t.payoutCents ?? 0))}</p>
          </div>
        </div>
        {refund ? (
          <p className="mt-2 rounded-lg bg-green-50 px-2 py-1.5 text-sm font-semibold text-green-800">
            One losing match refund: {formatUsd(refund)} added to your balance
          </p>
        ) : null}
        {t.postponedDeductionCents ? (
          <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1.5 text-sm text-amber-800">
            Postponement rule: {formatUsd(t.postponedDeductionCents)} taken off the winnings, because a match on this ticket did not start in time.
          </p>
        ) : t.status === 'open' && t.selections.some((x) => x.result === 'void' && x.voidReason?.endsWith('(postponed)')) ? (
          <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1.5 text-sm text-amber-800">
            A match did not start in time and was removed. If the ticket wins, the postponement rule deduction applies (already taken off the potential return).
          </p>
        ) : null}
        {t.voidReason && <p className="mt-2 px-1 text-xs text-muted">Voided: {t.voidReason}</p>}
        {t.status === 'cashed_out' && t.payoutCents ? (
          <p role="status" className="mt-2 rounded-lg bg-green-50 px-2 py-1.5 text-sm font-semibold text-green-800">
            Cashed out {formatUsd(t.payoutCents)}. It&apos;s in your balance.
          </p>
        ) : null}
      </footer>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line px-4 py-3">
        <span className="text-sm text-muted">{settled && t.settledAt ? `Settled ${shortWhen(t.settledAt)}` : `Placed ${shortWhen(t.placedAt)}`}</span>
        <TicketBarcode ticketId={t.id} placedAt={t.placedAt} stakeCents={t.stakeCents} status={t.status} />
      </div>
      {canDelete && settled && (
        <div className="flex justify-end border-t border-line px-4 py-2">
          <DeleteTicketButton ticketId={t.id} />
        </div>
      )}
      {t.status === 'open' && t.cashout && <CashoutButton ticketId={t.id} offer={t.cashout} />}
    </article>
  );
}

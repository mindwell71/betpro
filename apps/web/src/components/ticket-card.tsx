import { ThumbsDown, ThumbsUp, Clock, Ban, Radio } from 'lucide-react';
import { formatUsd } from '@betpro/shared';
import { CashoutButton } from './cashout-button';
import { TicketBarcode } from './ticket-barcode';

export interface TicketView {
  id: number;
  stakeCents: number;
  totalOdds: number;
  potentialPayoutCents: number;
  status: 'open' | 'won' | 'lost' | 'void' | 'cashed_out';
  /** Open tickets: the current cash-out offer, or why there is none. */
  cashout?: { available: true; amountCents: number } | { available: false; reason: string };
  payoutCents: number | null;
  grossPayoutCents?: number | null;
  commissionCents?: number | null;
  placedAt: string;
  settledAt: string | null;
  voidReason?: string | null;
  /** One losing match refund paid on a lost ticket. */
  refundCents?: number | null;
  selections: {
    eventName: string;
    marketName: string;
    selectionName: string;
    odds: number;
    result: 'pending' | 'won' | 'lost' | 'void';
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

const TZ = 'Africa/Harare';
/** 31/10/2026 22:00 */
const kickoff = (iso: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
};
/** 1 Nov, 17:58 */
const shortWhen = (iso: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day} ${p.month}, ${p.hour}:${p.minute}`;
};

const MARKET_SHORT: Record<string, string> = { '1x2': '1X2', double_chance: 'Double chance', over_under_1_5: 'Total goals 1.5', over_under_2_5: 'Total goals 2.5', over_under_3_5: 'Total goals 3.5', over_under_4_5: 'Total goals 4.5', btts: 'Both teams to score' };
const marketLabel = (l: Leg) => (l.marketKey && MARKET_SHORT[l.marketKey]) || l.marketName;
/** "1 · Aston Villa"; "Over 2.5"; "Yes" */
const pickText = (l: Leg) => (l.label && !l.selectionName.toLowerCase().includes(l.label.toLowerCase()) ? `${l.label} · ${l.selectionName}` : l.selectionName);
const teams = (l: Leg) => l.eventName.replace(' vs ', ' - ');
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
          : live
            ? { text: 'Live', cls: 'bg-red-500', Icon: Radio }
            : { text: 'Open', cls: 'bg-brand-600', Icon: Clock };
  return (
    <span className={`absolute right-0 top-0 flex items-center gap-1.5 rounded-bl-2xl rounded-tr-2xl px-4 py-2 text-sm font-black uppercase tracking-wide text-white ${cfg.cls}`}>
      <cfg.Icon className="size-4.5 fill-white/90" aria-hidden /> {cfg.text}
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

const RESULT_TEXT: Record<Leg['result'], string> = { pending: 'Open', won: 'Won', lost: 'Lost', void: 'Void' };
const STATUS = {
  open: { label: 'Open', cls: 'bg-blue-100 text-blue-700' },
  won: { label: 'Won', cls: 'bg-green-100 text-green-800' },
  lost: { label: 'Lost', cls: 'bg-red-100 text-red-700' },
  void: { label: 'Void · refunded', cls: 'bg-gray-100 text-gray-700' },
  cashed_out: { label: 'Cashed out', cls: 'bg-amber-100 text-amber-800' },
} as const;

export function TicketCard({ t }: { t: TicketView }) {
  const s = STATUS[t.status];
  const gs = groups(t.selections);
  const settled = t.status !== 'open';
  const refund = t.status === 'lost' && t.refundCents ? t.refundCents : 0;
  return (
    <article className="overflow-hidden rounded-2xl bg-white ring-1 ring-line" aria-label={`Ticket ${t.id}`}>
      <header className="flex items-center justify-between gap-2 px-4 pb-1 pt-3">
        <p className="text-sm font-bold">
          Ticket #{t.id} <span className="font-normal text-muted">· {gs.length > 1 ? `Multiple (${gs.length})` : gs[0]?.combo ? 'COMBINED' : 'Single'}</span>
        </p>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${s.cls}`}>{s.label}</span>
      </header>

      <ol className="space-y-3 p-3">
        {gs.map((g, n) => {
          const first = g.legs[0]!;
          const live = first.eventStatus === 'live';
          const score = scoreLine(first);
          if (g.combo) {
            const result = comboResult(g.legs);
            return (
              <li key={`c${g.combo}`} className="relative rounded-2xl bg-[#eef0fb] p-4 pr-3" aria-label={`COMBINED, ${g.legs.length} Selections`}>
                <Badge result={result} live={live} />
                <p className="pr-24 text-[15px]"><b>{n + 1}.</b> {kickoff(first.startsAt)}</p>
                {league(first) && <p className="mt-2 text-muted">{league(first)}</p>}
                <p className="text-muted">{teams(first)}</p>
                <p className="mt-2 text-sm font-semibold text-muted">COMBINED · {g.legs.length} Selections</p>
                <div className="flex items-start justify-between gap-3">
                  <ul className="min-w-0 space-y-0.5">
                    {g.legs.map((l, j) => (
                      <li key={j} className="flex items-center gap-1.5">
                        <span className={`size-2 shrink-0 rounded-full ${l.result === 'won' ? 'bg-green-600' : l.result === 'lost' ? 'bg-red-600' : 'bg-brand-600'}`} aria-hidden />
                        <span className="truncate text-lg font-bold text-navy-900">{pickText(l)}</span>
                        <span className="sr-only">{RESULT_TEXT[l.result]}</span>
                      </li>
                    ))}
                  </ul>
                  <span className="shrink-0 text-xl tabular-nums tracking-wider">{(first.comboOdds ?? 0).toFixed(2)}</span>
                </div>
                {score && <p className="mt-1 text-muted">{score}</p>}
                {first.voidReason && <p className="mt-1 text-sm font-semibold text-amber-700">{first.voidReason}</p>}
              </li>
            );
          }
          return (
            <li key={n} className="relative rounded-2xl bg-[#eef0fb] p-4 pr-3">
              <Badge result={first.result} live={live} />
              <p className="pr-24 text-[15px]"><b>{n + 1}.</b> {kickoff(first.startsAt)}</p>
              {league(first) && <p className="mt-2 text-muted">{league(first)}</p>}
              <p className="text-muted">{teams(first)}</p>
              <p className="mt-2 text-sm font-semibold text-muted">{marketLabel(first)}</p>
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 truncate text-xl font-bold text-navy-900">{pickText(first)}</p>
                <span className="shrink-0 text-xl tabular-nums tracking-wider">{first.odds.toFixed(2)}</span>
              </div>
              {score && <p className="mt-1 text-muted">{score}</p>}
              {first.voidReason && <p className="mt-1 text-sm font-semibold text-amber-700">{first.voidReason}</p>}
            </li>
          );
        })}
      </ol>

      <footer className="mx-3 border-t border-dashed border-gray-300 pt-3">
        <div className="grid grid-cols-3 gap-2 px-1">
          <div><p className="text-muted">Stake</p><p className="text-lg font-bold tabular-nums">{formatUsd(t.stakeCents)}</p></div>
          <div className="text-center"><p className="text-muted">Total odds</p><p className="text-lg font-bold tabular-nums tracking-wider">{t.totalOdds.toFixed(2)}</p></div>
          <div className="text-right">
            <p className="text-muted">{t.status === 'open' ? 'Potential return' : t.status === 'cashed_out' ? 'Cashed out' : t.status === 'void' ? 'Refunded' : refund ? 'Refund' : 'Return'}</p>
            <p className={`text-lg font-bold tabular-nums ${t.status === 'won' || refund ? 'text-green-700' : ''}`}>{formatUsd(t.status === 'open' ? t.potentialPayoutCents : refund ? refund : (t.payoutCents ?? 0))}</p>
          </div>
        </div>
        {t.status === 'won' && t.grossPayoutCents != null && t.commissionCents != null && (
          <p className="mt-2 px-1 text-xs text-muted">
            Winnings {formatUsd(t.grossPayoutCents)} − BetProStar commission {formatUsd(t.commissionCents)} (40% of net winnings {formatUsd(t.grossPayoutCents - t.stakeCents)}) = {formatUsd(t.payoutCents ?? 0)} paid
          </p>
        )}
        {refund ? (
          <p className="mt-2 rounded-lg bg-green-50 px-2 py-1.5 text-sm font-semibold text-green-800">
            One losing match refund: {formatUsd(refund)} added to your balance
          </p>
        ) : null}
        {t.voidReason && <p className="mt-2 px-1 text-xs text-muted">Voided: {t.voidReason}</p>}
      </footer>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line px-4 py-3">
        <span className="text-sm text-muted">{settled && t.settledAt ? `Settled ${shortWhen(t.settledAt)}` : `Placed ${shortWhen(t.placedAt)}`}</span>
        <TicketBarcode ticketId={t.id} placedAt={t.placedAt} stakeCents={t.stakeCents} status={t.status} />
      </div>
      {t.status === 'open' && t.cashout && <CashoutButton ticketId={t.id} offer={t.cashout} />}
    </article>
  );
}

import { formatUsd } from '@betpro/shared';
import { CashoutButton } from './cashout-button';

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
    /** COMBINED picks share a group number and the combined price. */
    comboGroup?: number | null;
    comboOdds?: number | null;
  }[];
}

const STATUS = {
  open: { label: 'Open', cls: 'bg-blue-100 text-blue-700' },
  won: { label: 'Won', cls: 'bg-green-100 text-green-800' },
  lost: { label: 'Lost', cls: 'bg-red-100 text-red-700' },
  void: { label: 'Void · refunded', cls: 'bg-gray-100 text-gray-700' },
  cashed_out: { label: 'Cashed out', cls: 'bg-amber-100 text-amber-800' },
} as const;

const RESULT = {
  pending: { label: 'Pending', cls: 'text-muted' },
  won: { label: 'Won', cls: 'text-green-700' },
  lost: { label: 'Lost', cls: 'text-red-600' },
  void: { label: 'Void', cls: 'text-muted' },
} as const;

type Leg = TicketView['selections'][number];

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

const comboResult = (legs: Leg[]): Leg['result'] =>
  legs.some((l) => l.result === 'lost') ? 'lost' : legs.some((l) => l.result === 'pending') ? 'pending' : legs.some((l) => l.result === 'void') ? 'void' : 'won';

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function TicketCard({ t }: { t: TicketView }) {
  const s = STATUS[t.status];
  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-white" aria-label={`Ticket ${t.id}`}>
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div>
          <p className="text-sm font-bold">Ticket #{t.id}</p>
          <p className="text-xs text-muted">{when(t.placedAt)} · {groups(t.selections).reduce((n, g) => n + (g.combo ? 1 : g.legs.length), 0) > 1 ? `Multiple (${groups(t.selections).reduce((n, g) => n + (g.combo ? 1 : g.legs.length), 0)})` : t.selections.some((l) => l.comboGroup) ? 'COMBINED' : 'Single'}</p>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${s.cls}`}>{s.label}</span>
      </header>
      <ul className="divide-y divide-line">
        {groups(t.selections).map((g) =>
          g.combo ? (
            <li key={`combo-${g.combo}`} className="px-4 py-2.5 text-sm" aria-label={`COMBINED, ${g.legs.length} Selections`}>
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-bold">
                  <span className="rounded bg-navy-900 px-1.5 py-0.5 tracking-wide text-white">COMBINED</span>
                  <span className="text-brand-600">{g.legs.length} Selections</span>
                </p>
                <span className="text-right">
                  <span className="block font-bold tabular-nums">{(g.legs[0]!.comboOdds ?? 0).toFixed(2)}</span>
                  <span className={`block text-xs font-semibold ${RESULT[comboResult(g.legs)].cls}`}>{RESULT[comboResult(g.legs)].label}</span>
                </span>
              </div>
              <p className="truncate text-xs text-muted">{g.legs[0]!.eventName}</p>
              <ul className="mt-1 space-y-0.5">
                {g.legs.map((l, j) => (
                  <li key={j} className="flex items-center justify-between gap-2">
                    <span className="truncate"><b>{l.selectionName}</b> <span className="text-xs text-muted">· {l.marketName}</span></span>
                    <span className={`shrink-0 text-xs font-semibold ${RESULT[l.result].cls}`}>{RESULT[l.result].label}</span>
                  </li>
                ))}
              </ul>
            </li>
          ) : (
            g.legs.map((l, i) => (
          <li key={i} className="flex items-start gap-3 px-4 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{l.selectionName}</p>
              <p className="truncate text-xs text-muted">{l.marketName} · {l.eventName}</p>
              <p className="text-xs text-muted">
                {l.eventStatus === 'live' ? <span className="font-bold text-red-600">LIVE </span> : null}
                {l.homeScore !== null && l.awayScore !== null ? `${l.homeScore}–${l.awayScore} · ` : ''}
                {when(l.startsAt)}
              </p>
              {l.voidReason && <p className="text-xs font-semibold text-amber-700">{l.voidReason}</p>}
            </div>
            <div className="text-right">
              <p className="font-bold tabular-nums">{l.odds.toFixed(2)}</p>
              <p className={`text-xs font-semibold ${RESULT[l.result].cls}`}>{RESULT[l.result].label}</p>
            </div>
          </li>
            ))
          ),
        )}
      </ul>
      <footer className="grid grid-cols-3 gap-2 border-t border-line bg-surface/60 px-4 py-2.5 text-sm">
        <div><p className="text-xs text-muted">Stake</p><p className="font-bold tabular-nums">{formatUsd(t.stakeCents)}</p></div>
        <div><p className="text-xs text-muted">Odds</p><p className="font-bold tabular-nums">{t.totalOdds.toFixed(2)}</p></div>
        <div className="text-right">
          <p className="text-xs text-muted">{t.status === 'open' ? 'Potential win' : t.status === 'won' ? 'Won' : t.status === 'void' ? 'Refunded' : t.status === 'cashed_out' ? 'Cashed out' : 'Payout'}</p>
          <p className={`font-bold tabular-nums ${t.status === 'won' ? 'text-green-700' : ''}`}>
            {formatUsd(t.status === 'open' ? t.potentialPayoutCents : (t.payoutCents ?? 0))}
          </p>
        </div>
      </footer>
      {t.status === 'won' && t.grossPayoutCents != null && t.commissionCents != null && (
        <p className="border-t border-line px-4 py-2 text-xs text-muted">
          Winnings {formatUsd(t.grossPayoutCents)} − BetProStar commission {formatUsd(t.commissionCents)} (40% of net winnings {formatUsd(t.grossPayoutCents - t.stakeCents)}) = {formatUsd(t.payoutCents ?? 0)} paid
        </p>
      )}
      {t.voidReason && <p className="border-t border-line px-4 py-2 text-xs text-muted">Voided: {t.voidReason}</p>}
      {t.status === 'open' && t.cashout && <CashoutButton ticketId={t.id} offer={t.cashout} />}
    </article>
  );
}

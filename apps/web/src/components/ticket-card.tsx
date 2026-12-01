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

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function TicketCard({ t }: { t: TicketView }) {
  const s = STATUS[t.status];
  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-white" aria-label={`Ticket ${t.id}`}>
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div>
          <p className="text-sm font-bold">Ticket #{t.id}</p>
          <p className="text-xs text-muted">{when(t.placedAt)} · {t.selections.length > 1 ? `Multiple (${t.selections.length})` : 'Single'}</p>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${s.cls}`}>{s.label}</span>
      </header>
      <ul className="divide-y divide-line">
        {t.selections.map((l, i) => (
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
        ))}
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

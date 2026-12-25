import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiRequest, canWrite, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { CorrectForm } from './correct-form';

export const metadata = { title: 'Ticket settlement' };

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
interface Review {
  ticket: { id: number; userId: number; status: string; stakeCents: number; payoutCents: number | null; settlementVersion: number; bonusStake: boolean; freeBetId: number | null };
  selections: { id: number; eventName: string; marketName: string; selectionName: string; odds: number; result: string; voidReason: string | null; history: HistoryRow[] }[];
}

const RESULT: Record<string, string> = { pending: 'Pending', won: 'Won', lost: 'Lost', void: 'Void', half_won: 'Half won', half_lost: 'Half lost' };
const CLS: Record<string, string> = { won: 'bg-green-100 text-green-800', half_won: 'bg-green-100 text-green-800', lost: 'bg-red-100 text-red-700', half_lost: 'bg-orange-100 text-orange-800', void: 'bg-gray-100 text-gray-700', pending: 'bg-blue-100 text-blue-700' };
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

/** One ticket: each selection's settlement history, and corrections with a recorded reason. */
export default async function TicketSettlementPage({ params }: { params: Promise<{ id: string }> }) {
  const ticketId = Number((await params).id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) notFound();
  const [me, r] = await Promise.all([apiRequest<Me>('/me'), apiRequest<Review>(`/tickets/${ticketId}/settlement`).catch(() => null)]);
  if (!r) notFound();
  const writable = canWrite(me.role);
  const t = r.ticket;
  return (
    <>
      <PageHeader
        title={`Ticket #${t.id}`}
        subtitle="Every settlement decision is kept: what decided it, the data used, and for corrections who and why. Correcting a result recalculates the ticket at once (winnings taken back or paid, never twice)."
      />
      <p className="mb-4 text-sm">
        <Link href={`/users/${t.userId}`} className="font-semibold text-brand-600 hover:underline">Player #{t.userId}</Link> · Stake {formatUsd(t.stakeCents)} ·{' '}
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${CLS[t.status] ?? 'bg-gray-100'}`}>{t.status}</span>
        {t.payoutCents !== null && <> · Paid {formatUsd(t.payoutCents)}</>}
        {t.settlementVersion > 0 && <> · Corrected {t.settlementVersion}×</>}
        {t.bonusStake && <> · <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">Bonus ticket</span></>}
        {t.freeBetId && <> · <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800">Free bet #{t.freeBetId}</span></>}
      </p>
      <div className="space-y-3">
        {r.selections.map((s) => (
          <Card key={s.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{s.eventName}</p>
                <p className="text-sm text-muted">
                  {s.marketName}: <span className="font-semibold text-ink">{s.selectionName}</span> @ {s.odds.toFixed(2)}
                </p>
                {s.voidReason && <p className="text-xs text-muted">{s.voidReason}</p>}
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${CLS[s.result] ?? ''}`}>{RESULT[s.result] ?? s.result}</span>
            </div>
            <h3 className="mt-3 text-xs font-bold uppercase tracking-wide text-muted">Settlement history</h3>
            {s.history.length === 0 ? (
              <p className="text-sm text-muted">Not settled yet: waiting for verified data or a staff result.</p>
            ) : (
              <ol className="mt-1 space-y-1 text-sm">
                {s.history.map((h) => (
                  <li key={h.id} className="rounded-lg border border-line px-3 py-2">
                    <span className="font-semibold">{h.previousResult ? `${RESULT[h.previousResult]} → ` : ''}{RESULT[h.result] ?? h.result}</span> · {SOURCE[h.source] ?? h.source}
                    {h.adminEmail && <> · by {h.adminEmail}</>} · <LocalTime iso={h.createdAt} />
                    {h.reason && <span className="block text-xs">{h.reason}</span>}
                    {dataLine(h.data) && <span className="block text-xs text-muted">{dataLine(h.data)}</span>}
                  </li>
                ))}
              </ol>
            )}
            {t.status !== 'cashed_out' && <CorrectForm ticketId={t.id} selectionId={s.id} current={s.result} disabled={!writable} />}
          </Card>
        ))}
      </div>
    </>
  );
}

import Link from 'next/link';
import { formatUsd, oneLossRefund } from '@betpro/shared';
import { apiRequest, canWrite, type BettingSettings, type Me, type SettingsResponse } from '@/lib/api';
import { resetRefundSettingsAction } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { RefundForm } from './refund-form';

export const metadata = { title: 'Loss refunds' };

interface Report {
  allTime: { count: number; totalCents: number };
  last7Days: { count: number; totalCents: number };
  data: { id: number; userId: number; phone: string; stakeCents: number; totalOdds: number; refundCents: number; refundedAt: string | null }[];
}

const odds = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Worked examples with the current settings, using the same calculation as the server. */
function examples(s: BettingSettings) {
  const rules = { enabled: true, minOddsMilli: s.oneLossMinOddsMilli, divisorMilli: s.oneLossDivisorMilli, minStakeCents: 0, maxRefundCents: s.oneLossMaxRefundCents };
  const divisor = s.oneLossDivisorMilli / 1000;
  return [
    [100, 2],
    [60, 1.5],
    [300, 2],
    [26, 4],
  ].map(([total, losing]) => {
    // the other matches won at total ÷ losing; the losing match lost at `losing`
    const r = oneLossRefund(
      [
        { result: 'won', oddsMilli: Math.round((total! / losing!) * 1000) },
        { result: 'lost', oddsMilli: Math.round(losing! * 1000) },
      ],
      100,
      false,
      rules,
    );
    const raw = total! / divisor / losing!;
    const capped = s.oneLossMaxRefundCents > 0 && Math.floor(raw * 100) > s.oneLossMaxRefundCents;
    return {
      text: `${odds(total!)} ÷ ${divisor} ÷ ${odds(losing!)}`,
      result: r.eligible ? formatUsd(r.refundCents) : r.reason === 'odds_too_low' ? `No refund (odds not above ${odds(s.oneLossMinOddsMilli / 1000)})` : 'No refund',
      capped,
    };
  });
}

export default async function RefundsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [me, s, report] = await Promise.all([apiRequest<Me>('/me'), apiRequest<SettingsResponse>('/settings'), apiRequest<Report>('/tickets/one-loss-refunds?limit=50')]);
  const b = s.betting;
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader
        title="Loss refunds"
        subtitle={`When a ticket loses by ONE match and its total odds are above ${odds(b.oneLossMinOddsMilli / 1000)}, the player gets back (total odds ÷ ${b.oneLossDivisorMilli / 1000}) ÷ the losing match's odds, in dollars${b.oneLossMaxRefundCents > 0 ? `, up to ${formatUsd(b.oneLossMaxRefundCents)}` : ''}. Paid to their balance automatically once all matches have finished.`}
      />
      {!b.oneLossRefundEnabled && <p role="alert" className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">Loss refunds are switched off: no refunds are being paid.</p>}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Refunds, last 7 days', String(report.last7Days.count)],
          ['Paid, last 7 days', formatUsd(report.last7Days.totalCents)],
          ['Refunds, all time', String(report.allTime.count)],
          ['Paid, all time', formatUsd(report.allTime.totalCents)],
        ].map(([label, value]) => (
          <Card key={label} className="p-4">
            <p className="text-sm text-muted">{label}</p>
            <p className="mt-1 text-xl font-bold tabular-nums" data-testid={`tile-${label}`}>{value}</p>
          </Card>
        ))}
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold">Refund settings</h2>
            <form action={resetRefundSettingsAction}>
              <ActionButton disabled={!writable} title="Total odds above 25.00, divide by 25, largest refund $3.00, stakes of $1.00 or more">Reset to defaults</ActionButton>
            </form>
          </div>
          <RefundForm key={sp.reset ?? 'form'} s={b} d={s.defaults} disabled={!writable} />
        </Card>
        <Card className="p-4">
          <h2 className="mb-1 font-bold">How it works with these settings</h2>
          <p className="mb-3 text-sm text-muted">Total odds ÷ {b.oneLossDivisorMilli / 1000} ÷ losing match odds. The stake does not change the amount. Not paid on free bets, bonus tickets or cashed-out tickets.</p>
          <table className="w-full text-sm" aria-label="Refund examples">
            <thead className="text-left text-muted">
              <tr><th className="py-1.5">Total odds ÷ divisor ÷ losing odds</th><th className="py-1.5 text-right">Refund</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {examples(b).map((e) => (
                <tr key={e.text}>
                  <td className="py-1.5 tabular-nums">{e.text}</td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{e.result}{e.capped && <span className="block text-xs font-normal text-muted">largest refund</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <h2 className="px-4 pt-4 font-bold">Latest refunds</h2>
        {report.data.length === 0 ? (
          <Empty>No loss refunds have been paid yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-muted">
                <tr><th className="px-4 py-2.5">Ticket</th><th className="px-4 py-2.5">Player</th><th className="px-4 py-2.5">Stake</th><th className="px-4 py-2.5">Total odds</th><th className="px-4 py-2.5">Refund</th><th className="px-4 py-2.5">Paid</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {report.data.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-semibold">#{r.id}</td>
                    <td className="px-4 py-2.5"><Link href={`/users/${r.userId}`} className="text-brand-700 hover:underline">{r.phone}</Link></td>
                    <td className="px-4 py-2.5 tabular-nums">{formatUsd(r.stakeCents)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{odds(r.totalOdds)}</td>
                    <td className="px-4 py-2.5 font-semibold tabular-nums text-green-700">{formatUsd(r.refundCents)}</td>
                    <td className="px-4 py-2.5 text-muted">{r.refundedAt ? <LocalTime iso={r.refundedAt} /> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

import Link from 'next/link';
import { headers } from 'next/headers';
import { formatUsd } from '@betpro/shared/commission';
import { apiRequest } from '@/lib/api';
import { Card, Empty, PageHeader } from '@/components/ui';

export const metadata = { title: 'Casino' };

interface Totals { betsCents: number; winsCents: number; refundsCents: number; profitCents: number; players: number; bets: number }
interface Movement { id: number; userId: number; phone: string; operation: 'debit' | 'credit' | 'rollback'; reason: string | null; amountCents: number; status: 'applied' | 'refused' | 'noop'; error: string | null; gameId: string | null; roundId: string | null; createdAt: string }
interface Report { status: { available: boolean; realMoney: boolean; currency: string }; today: Totals; week: Totals; month: Totals; latest: Movement[] }

const OP: Record<Movement['operation'], string> = { debit: 'Bet', credit: 'Win', rollback: 'Refund' };
const signed = (c: number) => `${c < 0 ? '−' : ''}${formatUsd(Math.abs(c))}`;

function Period({ title, t }: { title: string; t: Totals }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</p>
      <p className={`mt-1 text-2xl font-bold ${t.profitCents < 0 ? 'text-red-600' : 'text-green-700'}`} data-testid={`casino-profit-${title}`}>{signed(t.profitCents)}</p>
      <p className="text-xs text-muted">profit (bets − wins − refunds)</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted">Bets</dt><dd className="text-right font-semibold">{formatUsd(t.betsCents)}</dd>
        <dt className="text-muted">Wins paid</dt><dd className="text-right font-semibold">{formatUsd(t.winsCents)}</dd>
        <dt className="text-muted">Refunds</dt><dd className="text-right font-semibold">{formatUsd(t.refundsCents)}</dd>
        <dt className="text-muted">Players</dt><dd className="text-right font-semibold">{t.players}</dd>
      </dl>
    </Card>
  );
}

export default async function CasinoAdminPage() {
  const r = await apiRequest<Report>('/casino');
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'YOUR-DOMAIN';
  const walletUrl = `https://${host.replace(/:\d+$/, '')}/api/casino/hzura/wallet`;
  return (
    <>
      <PageHeader title="Casino" subtitle="HZURA casino games: bets and wins go through players’ main balance." />
      <Card className="mb-4 p-4 text-sm">
        <p>
          <span className="font-semibold">Status: </span>
          {!r.status.available ? (
            <span className="font-semibold text-amber-700">Not connected. Enter the HZURA API key in <Link href="/integrations" className="underline">Keys &amp; integrations</Link>.</span>
          ) : r.status.realMoney ? (
            <span className="font-semibold text-green-700">Connected: real money and demo ({r.status.currency})</span>
          ) : (
            <span className="font-semibold text-amber-700">Demo only: add the wallet signing secret in Keys &amp; integrations for real-money play.</span>
          )}
        </p>
        <p className="mt-2">
          <span className="font-semibold">Wallet address for HZURA: </span>
          <code className="break-all rounded bg-surface px-1.5 py-0.5" data-testid="casino-wallet-url">{walletUrl}</code>
        </p>
      </Card>
      <div className="grid gap-3 sm:grid-cols-3">
        <Period title="Today" t={r.today} />
        <Period title="7 days" t={r.week} />
        <Period title="30 days" t={r.month} />
      </div>
      <Card className="mt-4 overflow-x-auto">
        <h2 className="px-4 pt-4 font-semibold">Latest casino movements</h2>
        {r.latest.length === 0 ? (
          <div className="p-4"><Empty>No casino bets yet.</Empty></div>
        ) : (
          <table className="mt-2 w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs uppercase text-muted">
              <tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Player</th><th className="px-4 py-2">Type</th><th className="px-4 py-2 text-right">Amount</th><th className="px-4 py-2">Game</th><th className="px-4 py-2">Result</th></tr>
            </thead>
            <tbody>
              {r.latest.map((m) => (
                <tr key={m.id} className="border-t border-line">
                  <td className="px-4 py-2 whitespace-nowrap">{new Date(m.createdAt).toLocaleString('en-GB', { timeZone: 'Africa/Harare', dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td className="px-4 py-2"><Link href={`/users/${m.userId}`} className="text-brand-700 underline">{m.phone}</Link></td>
                  <td className="px-4 py-2">{OP[m.operation]}</td>
                  <td className="px-4 py-2 text-right font-semibold">{formatUsd(m.amountCents)}</td>
                  <td className="px-4 py-2 text-xs">{m.gameId ?? '—'}</td>
                  <td className="px-4 py-2 text-xs">{m.status === 'applied' ? 'Done' : m.status === 'noop' ? 'No money moved' : `Refused (${(m.error ?? '').replace(/_/g, ' ')})`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

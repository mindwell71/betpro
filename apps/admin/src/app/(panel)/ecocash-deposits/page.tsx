import Link from 'next/link';
import { apiRequest, canWrite, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { Decide, SettingsForm, type ManualSettings } from './forms';

export const metadata = { title: 'EcoCash deposits' };

interface Row {
  id: number;
  userId: number;
  playerName: string | null;
  playerPhone: string;
  amountCents: number;
  reference: string;
  senderPhone: string;
  receivingNumber: string;
  smsText: string;
  status: 'pending' | 'approved' | 'rejected';
  creditedEarly: boolean;
  lockedCents: number;
  spentCents: number;
  winningsCents: number;
  reversedCents: number;
  checks: { key: string; ok: boolean; label: string }[];
  adminNote: string | null;
  playerApproved: number;
  playerRejected: number;
  createdAt: string;
  decidedAt: string | null;
}

const TABS = [
  { id: 'pending', label: 'Waiting' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'all', label: 'All' },
] as const;

export default async function EcocashDepositsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const status = TABS.some((t) => t.id === sp.status) ? sp.status! : 'pending';
  const [me, list, settings] = await Promise.all([apiRequest<Me>('/me'), apiRequest<{ data: Row[]; pending: number }>(`/manual-deposits?status=${status}`), apiRequest<ManualSettings>('/manual-deposits/settings')]);
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader
        title="EcoCash deposits"
        subtitle="Players send EcoCash to your number and paste the SMS. The money is added at once but locked: it can be bet, not withdrawn. Check each one on your EcoCash statement. Approve: it becomes withdrawable. Reject: what is left of it, and anything won with it, is taken back; money already lost stays lost."
      />
      <div className="mb-3 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link key={t.id} href={`/ecocash-deposits?status=${t.id}`} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${status === t.id ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}>
            {t.label}{t.id === 'pending' && list.pending > 0 ? ` (${list.pending})` : ''}
          </Link>
        ))}
      </div>
      <Card className="mb-6">
        {list.data.length === 0 ? (
          <Empty>{status === 'pending' ? 'Nothing waiting to be checked.' : 'No deposits here.'}</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((d) => (
              <li key={d.id} className="grid gap-3 p-4 lg:grid-cols-[1fr_1.2fr_auto]" data-testid={`manual-${d.reference}`}>
                <div className="text-sm">
                  <p className="text-xl font-black tabular-nums">{formatUsd(d.amountCents)}</p>
                  <p className="font-mono font-semibold">{d.reference}</p>
                  <p>From <b className="tabular-nums">{d.senderPhone}</b> to <span className="tabular-nums">{d.receivingNumber}</span></p>
                  <p>
                    Player: <Link href={`/users/${d.userId}`} className="font-semibold text-brand-700 hover:underline">{d.playerName ?? d.playerPhone}</Link>{' '}
                    <span className="text-xs text-muted">({d.playerApproved} approved, <span className={d.playerRejected ? 'font-bold text-red-600' : ''}>{d.playerRejected} rejected</span>)</span>
                  </p>
                  <p className="text-xs text-muted"><LocalTime iso={d.createdAt} />{d.decidedAt ? <> · decided <LocalTime iso={d.decidedAt} /></> : null}</p>
                </div>
                <div className="space-y-2 text-sm">
                  <pre className="whitespace-pre-wrap rounded-lg bg-surface p-2 font-sans text-xs">{d.smsText}</pre>
                  <ul className="flex flex-wrap gap-1.5 text-xs">
                    {d.checks.map((c) => (
                      <li key={c.key} className={`rounded-full px-2 py-0.5 font-semibold ${c.ok ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'}`}>{c.ok ? '✓' : '✗'} {c.label}</li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted">
                    {d.creditedEarly ? 'Credited at once' : 'Not credited yet (waits for approval)'} · staked {formatUsd(d.spentCents)} · won back {formatUsd(d.winningsCents)} · still locked <b>{formatUsd(d.lockedCents)}</b>
                    {d.reversedCents > 0 ? <> · taken back {formatUsd(d.reversedCents)}</> : null}
                  </p>
                  {d.adminNote && <p className="text-xs">Note: {d.adminNote}</p>}
                </div>
                <div>
                  {d.status === 'pending' ? (
                    writable ? <Decide id={d.id} reverseCents={formatUsd(d.lockedCents)} /> : <span className="text-xs text-muted">Waiting</span>
                  ) : (
                    <span className={`rounded-full px-2 py-1 text-xs font-bold ${d.status === 'approved' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'}`}>{d.status === 'approved' ? 'Approved' : 'Rejected'}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="p-4">
        <h2 className="mb-3 font-bold">Settings</h2>
        <SettingsForm s={settings} disabled={!writable} />
      </Card>
    </>
  );
}

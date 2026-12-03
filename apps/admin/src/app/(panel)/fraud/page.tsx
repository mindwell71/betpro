import Link from 'next/link';
import type { FraudSettings } from '@betpro/shared';
import { apiRequest, canWrite, type FraudAlertsPage, type Me } from '@/lib/api';
import { reviewFraudAlertAction, setPlayerFrozenAction } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { FraudSettingsForm } from './settings-form';

export const metadata = { title: 'Anti-fraud' };

const ACTION_STYLE = {
  off: 'bg-surface text-muted',
  flag: 'bg-amber-100 text-amber-800',
  freeze: 'bg-blue-100 text-blue-800',
  suspend: 'bg-red-100 text-red-700',
} as const;
const ACTION_LABEL = { off: 'Off', flag: 'Flagged', freeze: 'Frozen', suspend: 'Suspended' } as const;
const STATUS_LABEL = { open: 'To review', cleared: 'Cleared', confirmed: 'Fraud confirmed' } as const;

export default async function FraudPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const status = ['open', 'cleared', 'confirmed', 'all'].includes(sp.status ?? '') ? sp.status! : 'open';
  const page = Math.max(1, Number(sp.page) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '25', ...(status !== 'all' && { status }) });
  const [me, list, settings] = await Promise.all([apiRequest<Me>('/me'), apiRequest<FraudAlertsPage>(`/fraud/alerts?${qs}`), apiRequest<FraudSettings>('/fraud/settings')]);
  const writable = canWrite(me.role);
  const href = (p: number) => `/fraud?${new URLSearchParams({ status, page: String(p) })}`;

  return (
    <>
      <PageHeader title="Anti-fraud" subtitle={`${list.open} alert${list.open === 1 ? '' : 's'} to review. Suspicious accounts are detected automatically and frozen or suspended according to the rules below.`} />
      <nav className="mb-3 flex flex-wrap gap-1.5" aria-label="Alert status">
        {(['open', 'confirmed', 'cleared', 'all'] as const).map((s) => (
          <Link key={s} href={`/fraud?status=${s}`} aria-current={s === status ? 'page' : undefined} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${s === status ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}>
            {s === 'all' ? 'All' : STATUS_LABEL[s]}
          </Link>
        ))}
      </nav>
      <Card className="mb-6 overflow-hidden">
        {list.data.length === 0 ? (
          <Empty>No alerts here.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-2.5">When</th>
                  <th className="px-4 py-2.5">Player</th>
                  <th className="px-4 py-2.5">What was detected</th>
                  <th className="px-4 py-2.5">Action taken</th>
                  <th className="px-4 py-2.5 text-right">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.map((a) => (
                  <tr key={a.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted"><LocalTime iso={a.createdAt} /></td>
                    <td className="px-4 py-2.5">
                      <Link href={`/users/${a.userId}`} className="block font-semibold hover:text-brand-600">{a.fullName ?? '—'}</Link>
                      <span className="block text-xs tabular-nums text-muted">{a.phone} · ID {a.userId}</span>
                      {a.playerStatus === 'suspended' ? <span className="text-xs font-semibold text-red-700">Suspended</span> : a.frozen && <span className="text-xs font-semibold text-blue-800">Frozen</span>}
                    </td>
                    <td className="max-w-sm px-4 py-2.5"><span className="block font-semibold">{a.ruleName}</span><span className="text-xs text-muted">{a.details}</span></td>
                    <td className="px-4 py-2.5"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ACTION_STYLE[a.action]}`}>{ACTION_LABEL[a.action]}</span></td>
                    <td className="px-4 py-2.5 text-right">
                      {a.status === 'open' ? (
                        <span className="inline-flex flex-wrap justify-end gap-1">
                          <form action={reviewFraudAlertAction.bind(null, a.id, 'clear')}>
                            <ActionButton disabled={!writable} title="Not fraud: close the alert and unfreeze the player if nothing else is open">Not fraud</ActionButton>
                          </form>
                          <form action={reviewFraudAlertAction.bind(null, a.id, 'confirm')}>
                            <ActionButton variant="danger" disabled={!writable} title="Fraud: suspend the account (signed out, cannot log in)">Fraud – suspend</ActionButton>
                          </form>
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-muted">{STATUS_LABEL[a.status]}</span>
                      )}
                      {a.status !== 'open' && a.frozen && a.playerStatus !== 'suspended' && (
                        <form action={setPlayerFrozenAction.bind(null, a.userId, false)} className="mt-1">
                          <ActionButton disabled={!writable}>Unfreeze</ActionButton>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={href} />
      <Card className="mt-6 p-4">
        <h2 className="mb-1 font-bold">Detection rules</h2>
        <p className="mb-4 text-sm text-muted">
          <b>Flag</b> = alert only. <b>Freeze</b> = the player can log in but cannot bet, cash out, withdraw or claim offers until you clear it. <b>Suspend</b> = signed out and blocked.
          Many people in Zimbabwe share one mobile-network address, so the two “network” rules are safest on Flag.
        </p>
        <FraudSettingsForm settings={settings} disabled={!writable} />
      </Card>
    </>
  );
}

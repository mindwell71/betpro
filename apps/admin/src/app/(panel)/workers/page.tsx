import Link from 'next/link';
import { formatUsd } from '@betpro/shared';
import { apiRequest, type Me } from '@/lib/api';
import { Card, Empty, PageHeader } from '@/components/ui';
import { ActiveToggle, AddWorkerForm, PlansForm, type Plans } from './forms';

export const metadata = { title: 'Workers' };

interface WorkerRow {
  id: number;
  userId: number;
  phone: string;
  displayName: string;
  position: 'till' | 'marketing';
  code: string;
  active: boolean;
  since: string;
  customers: number;
  lockedCents: number;
  paidCents: number;
  thisMonthCents: number;
  targets: { id: string; label: string; metric: string; value: number; level: number; levels: number; earnedCents: number }[];
}

const POSITION = { till: 'Till operator', marketing: 'Marketing' } as const;
const show = (metric: string, v: number) => (metric === 'deposit_volume' ? formatUsd(v) : v.toLocaleString('en-US'));

export default async function WorkersPage() {
  const me = await apiRequest<Me>('/me');
  if (me.role !== 'owner') return <Card className="p-6 text-sm">Only the owner can see workers.</Card>;
  const [{ month, workers }, { plans }] = await Promise.all([
    apiRequest<{ month: string; workers: WorkerRow[] }>('/workers'),
    apiRequest<{ plans: Plans }>('/workers/plans'),
  ]);
  const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  const total = (k: 'lockedCents' | 'paidCents' | 'thisMonthCents') => workers.reduce((a, w) => a + w[k], 0);

  return (
    <>
      <PageHeader
        title="Workers"
        subtitle="Till operators and marketing workers. You approve applications in Job applications, or add a worker here. Pay is worked out at month end, locked, and paid into their balance every Monday at 08:00, all automatically."
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Workers', String(workers.length)],
          [`Earned in ${monthName}`, formatUsd(total('thisMonthCents'))],
          ['Locked (to pay Monday)', formatUsd(total('lockedCents'))],
          ['Paid so far', formatUsd(total('paidCents'))],
        ].map(([label, value]) => (
          <Card key={label} className="p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
            <p className="mt-1 text-xl font-black tabular-nums">{value}</p>
          </Card>
        ))}
      </div>

      <Card className="mb-4 p-4">
        <h2 className="mb-1 font-bold">Add a worker</h2>
        <p className="mb-3 text-sm text-muted">No application needed: enter the phone number of their BetProStar player account. They get their own link and the job's targets at once.</p>
        <AddWorkerForm />
      </Card>

      {workers.length === 0 ? (
        <Empty>No workers yet. Add one above, or approve a Till operator or Marketing application in Job applications.</Empty>
      ) : (
        <div className="space-y-2.5">
          {workers.map((w) => (
            <Card key={w.id} className="p-4">
              <div data-testid="worker-row" className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-bold">
                    {w.displayName}{' '}
                    <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-700">{POSITION[w.position]}</span>
                    {!w.active && <span className="ml-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-red-700">Paused</span>}
                  </p>
                  <p className="text-xs text-muted">
                    <Link href={`/users/${w.userId}`} className="text-brand-600 hover:underline">
                      {w.phone}
                    </Link>{' '}
                    · link code {w.code} · {w.customers} customers
                  </p>
                </div>
                <div className="flex items-center gap-4 text-right text-sm">
                  <p>
                    <span className="block text-xs text-muted">This month</span>
                    <b className="tabular-nums">{formatUsd(w.thisMonthCents)}</b>
                  </p>
                  <p>
                    <span className="block text-xs text-muted">Locked</span>
                    <b className="tabular-nums">{formatUsd(w.lockedCents)}</b>
                  </p>
                  <p>
                    <span className="block text-xs text-muted">Paid</span>
                    <b className="tabular-nums">{formatUsd(w.paidCents)}</b>
                  </p>
                  <ActiveToggle id={w.id} active={w.active} />
                </div>
              </div>
              <ul className="mt-2 grid gap-1.5 text-xs sm:grid-cols-3">
                {w.targets.map((t) => (
                  <li key={t.id} className="rounded-lg bg-surface px-2.5 py-1.5">
                    <span className="block text-muted">{t.label}</span>
                    <b className="tabular-nums">{show(t.metric, t.value)}</b> · level {t.level} of {t.levels}
                    {t.earnedCents > 0 && <span className="text-green-700"> · {formatUsd(t.earnedCents)}</span>}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}

      <Card className="mt-6 p-4">
        <h2 className="mb-3 text-lg font-bold">Monthly targets and pay levels</h2>
        <PlansForm plans={plans} />
      </Card>
    </>
  );
}

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiRequest, ApiError, canWrite, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { ActionButton } from '@/components/action-button';
import { removeAgentChangeAction } from '../../../../actions';

export const metadata = { title: 'Agent manual changes' };

type Changes = {
  money: { id: number; amountCents: number; reason: string; createdAt: string; released: boolean }[];
  signups: { id: number; delta: number; reason: string; createdAt: string }[];
};

/** Every money and sign-up change staff made by hand for one agent; each can be removed. */
export default async function AgentChangesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const sp = await searchParams;
  let c: Changes;
  try {
    c = await apiRequest<Changes>(`/agents/${id}/manual-changes`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const [me, list] = await Promise.all([apiRequest<Me>('/me'), apiRequest<{ data: { id: number; displayName: string }[] }>('/agents')]);
  const name = list.data.find((a) => a.id === Number(id))?.displayName ?? `Agent #${id}`;
  const writable = canWrite(me.role);
  return (
    <>
      <Link href="/agents" className="text-sm text-brand-700 hover:underline">← Agents</Link>
      <PageHeader title={`Manual changes: ${name}`} subtitle="Money and sign-ups added or taken off by hand. Removing one undoes it as if it was never made." />
      {sp.error && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
      {sp.ok && <p role="status" className="mb-3 rounded-lg bg-green-50 p-3 text-sm text-green-800">{sp.ok}</p>}

      <h2 className="mb-2 font-bold">Money</h2>
      <Card className="mb-5 overflow-x-auto">
        {c.money.length === 0 ? (
          <Empty>No money changes.</Empty>
        ) : (
          <table className="w-full text-sm" aria-label="Money changes">
            <tbody className="divide-y divide-line">
              {c.money.map((m) => (
                <tr key={m.id}>
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted"><LocalTime iso={m.createdAt} /></td>
                  <td className={`px-4 py-2.5 font-bold tabular-nums ${m.amountCents > 0 ? 'text-green-700' : 'text-red-600'}`}>{m.amountCents > 0 ? '+' : '−'}{formatUsd(Math.abs(m.amountCents))}</td>
                  <td className="px-4 py-2.5">{m.reason}</td>
                  <td className="px-4 py-2.5 text-right">
                    {m.released ? (
                      <span className="text-xs text-muted">Already paid out</span>
                    ) : (
                      writable && (
                        <form action={removeAgentChangeAction.bind(null, Number(id), 'money', m.id)}>
                          <ActionButton variant="danger">Remove</ActionButton>
                        </form>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <h2 className="mb-2 font-bold">Sign-ups</h2>
      <Card className="overflow-x-auto">
        {c.signups.length === 0 ? (
          <Empty>No sign-up changes.</Empty>
        ) : (
          <table className="w-full text-sm" aria-label="Sign-up changes">
            <tbody className="divide-y divide-line">
              {c.signups.map((s) => (
                <tr key={s.id}>
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted"><LocalTime iso={s.createdAt} /></td>
                  <td className={`px-4 py-2.5 font-bold tabular-nums ${s.delta > 0 ? 'text-green-700' : 'text-red-600'}`}>{s.delta > 0 ? '+' : ''}{s.delta} sign-ups</td>
                  <td className="px-4 py-2.5">{s.reason}</td>
                  <td className="px-4 py-2.5 text-right">
                    {writable && (
                      <form action={removeAgentChangeAction.bind(null, Number(id), 'signups', s.id)}>
                        <ActionButton variant="danger">Remove</ActionButton>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

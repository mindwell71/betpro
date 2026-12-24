import Link from 'next/link';
import { apiRequest, canWrite, type AgentCompetition, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { createCompetitionPresetsAction, deleteCompetitionAction, evaluateCompetitionsAction, setCompetitionRunning } from '../../actions';
import { DeleteButton } from '@/components/delete-button';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { CompetitionForm } from './competition-form';
import { formatProgress, METRIC_LABEL } from './metric';

export const metadata = { title: 'Agent competitions' };

export default async function AgentCompetitionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [me, { data }] = await Promise.all([apiRequest<Me>('/me'), apiRequest<{ data: AgentCompetition[] }>('/agent-competitions')]);
  const writable = canWrite(me.role);
  const now = Date.now();
  const state = (c: AgentCompetition) => (!c.active ? 'Off' : new Date(c.startsAt).getTime() > now ? 'Upcoming' : new Date(c.endsAt).getTime() <= now ? 'Ended' : 'Running');
  return (
    <>
      <PageHeader title="Agent competitions" subtitle="Set targets for agents. When an agent reaches a level, its bonus is added to their commission automatically, once.">
        <form action={evaluateCompetitionsAction}>
          <ActionButton disabled={!writable} title="Check progress and pay reached levels now. This also runs every 10 minutes.">Check now</ActionButton>
        </form>
      </PageHeader>
      {sp.presets && (
        <p role="status" className={`mb-3 rounded-lg px-3 py-2 text-sm ${sp.presets === 'error' ? 'bg-red-50 text-red-800' : 'bg-green-50 text-green-800'}`}>
          {sp.presets === 'error'
            ? 'Could not create the competitions. Try again.'
            : sp.presets === '0'
              ? 'These competitions are already running, so nothing new was added.'
              : `${sp.presets} hard competitions created and running from now.`}
        </p>
      )}
      <Card className="mb-4 p-4">
        <h2 className="font-bold">Ready-made hard competitions</h2>
        <p className="mt-1 text-sm text-muted">
          Six competitions with high targets and small rewards: Monthly Sign-up Champion, First Deposit Rush, Big Depositors Club, Turnover King, Weekly Sprint and Quarter
          Legend. They start now; you can switch any of them off or delete it below. Ones already running are not added twice.
        </p>
        <form action={createCompetitionPresetsAction} className="mt-3">
          <ActionButton disabled={!writable}>Create the 6 hard competitions</ActionButton>
        </form>
      </Card>
      <Card className="mb-4 p-4">
        <h2 className="mb-3 font-bold">New competition</h2>
        <CompetitionForm disabled={!writable} />
      </Card>
      <Card className="overflow-x-auto">
        {data.length === 0 ? (
          <Empty>No competitions yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Competition</th><th className="px-4 py-2.5">Dates</th><th className="px-4 py-2.5">Levels</th><th className="px-4 py-2.5">Paid</th><th className="px-4 py-2.5 text-right">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2.5"><Link href={`/agent-competitions/${c.id}`} className="block font-semibold hover:underline">{c.name}</Link><span className="text-xs text-muted">{METRIC_LABEL[c.metric]}{c.metric === 'depositing_signups' && c.minDepositCents ? ` at least ${formatUsd(c.minDepositCents)}` : ''}</span></td>
                  <td className="px-4 py-2.5 text-xs text-muted"><LocalTime iso={c.startsAt} /> – <LocalTime iso={c.endsAt} /></td>
                  <td className="px-4 py-2.5 text-xs">
                    {c.tiers.map((t, i) => <span key={i} className="block">L{i + 1}: {formatProgress(c.metric, t.target)} → {formatUsd(t.rewardCents)}</span>)}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{c.bonusesPaid} · {formatUsd(c.bonusCents)}</td>
                  <td className="px-4 py-2.5 text-right">
                    <form action={setCompetitionRunning.bind(null, c.id, !c.active)} className="inline-flex items-center gap-2">
                      <span className="text-xs font-semibold">{state(c)}</span>
                      <ActionButton variant={c.active ? 'danger' : 'default'} disabled={!writable}>{c.active ? 'Turn off' : 'Turn on'}</ActionButton>
                    </form>
                    <span className="mt-1 block">
                      <DeleteButton action={deleteCompetitionAction.bind(null, c.id)} disabled={!writable} confirm={`Delete the competition "${c.name}"? Bonuses already paid to agents stay paid.`} />
                    </span>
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

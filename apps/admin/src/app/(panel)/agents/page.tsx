import { apiRequest, canWrite, type AdminAgent, type Me } from '@/lib/api';
import { newAgentLink, setAgentRate, setAgentStatus } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { CreateAgentForm } from './create-agent-form';

export const metadata = { title: 'Agents' };

export default async function AgentsPage() {
  const [me, { data }] = await Promise.all([apiRequest<Me>('/me'), apiRequest<{ data: AdminAgent[] }>('/agents')]);
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader title="Agents" subtitle="Agents share a personal link with a random code (no names, nothing about betting). Players who sign up through it become their customers." />
      <Card className="mb-4 p-4">
        <h2 className="mb-1 font-bold">Add an agent</h2>
        <p className="mb-3 text-sm text-muted">The person must first register and verify a normal player account. They then see “Agent dashboard” in their account.</p>
        <CreateAgentForm disabled={!writable} />
      </Card>
      <Card className="overflow-x-auto">
        {data.length === 0 ? (
          <Empty>No agents yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Agent</th><th className="px-4 py-2.5">Link code</th><th className="px-4 py-2.5">Clicks</th><th className="px-4 py-2.5">Sign ups</th><th className="px-4 py-2.5">Commission</th><th className="px-4 py-2.5">Since</th><th className="px-4 py-2.5 text-right">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5"><span className="block font-semibold">{a.displayName}</span><span className="text-xs tabular-nums text-muted">{a.phone}</span></td>
                  <td className="px-4 py-2.5">
                    <form action={newAgentLink.bind(null, a.id)} className="flex items-center gap-2">
                      <span className="font-mono text-xs">/r/{a.code}</span>
                      <ActionButton disabled={!writable} title="Give this agent a new random link. The old link stops working.">New link</ActionButton>
                    </form>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{a.clicks}</td>
                  <td className="px-4 py-2.5 tabular-nums">{a.signups}</td>
                  <td className="px-4 py-2.5">
                    <form action={setAgentRate.bind(null, a.id)} className="flex items-center gap-1.5">
                      <input name="commissionRate" type="number" min={0} max={100} step={0.01} defaultValue={a.commissionRateBp / 100} disabled={!writable} aria-label={`Commission for ${a.displayName}`} className="w-16 rounded-md border border-line px-2 py-1 text-sm" />
                      <span className="text-xs text-muted">% {a.commissionBasis === 'net_revenue' ? 'net rev.' : 'deposits'}</span>
                      <ActionButton disabled={!writable}>Save</ActionButton>
                    </form>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5"><LocalTime iso={a.createdAt} /></td>
                  <td className="px-4 py-2.5 text-right">
                    <form action={setAgentStatus.bind(null, a.id, a.status === 'active' ? 'suspended' : 'active')} className="inline-flex items-center gap-2">
                      <span className={`text-xs font-semibold ${a.status === 'active' ? 'text-green-700' : 'text-red-600'}`}>{a.status === 'active' ? 'Active' : 'Suspended'}</span>
                      <ActionButton variant={a.status === 'active' ? 'danger' : 'default'} disabled={!writable}>{a.status === 'active' ? 'Suspend' : 'Reactivate'}</ActionButton>
                    </form>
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

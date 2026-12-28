import Link from 'next/link';
import { apiRequest, canWrite, type AdminAgent, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { newAgentLink, setAgentPlan, setAgentStatus } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { RequestRow, type AgentRequest } from './requests';
import { AgentLevelsForm, type AgentLevelsValue } from './levels-form';
import { AgentAdjustForm } from './adjust-form';
import { AgentSignupsForm } from './signups-form';

export const metadata = { title: 'Agents' };

export default async function AgentsPage() {
  const [me, { data }, requests, decided, levels] = await Promise.all([
    apiRequest<Me>('/me'),
    apiRequest<{ data: AdminAgent[] }>('/agents'),
    apiRequest<{ data: AgentRequest[] }>('/agent-applications?status=pending'),
    apiRequest<{ data: AgentRequest[] }>('/agent-applications?status=all'),
    apiRequest<AgentLevelsValue>('/agents/levels'),
  ]);
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader title="Agents" subtitle="Players become agents automatically when they ask. Agents share a personal link with a random code (no names, nothing about betting). Players who sign up through it become their customers." />
      <Card className="mb-4">
        <div className="border-b border-line px-4 py-3">
          <h2 className="font-bold">Requests to become an agent {requests.data.length > 0 && <span className="ml-1 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{requests.data.length}</span>}</h2>
          <p className="text-sm text-muted">Players ask from “Become an agent” in their account and are approved automatically at once (standard plan). Only a request that could not be approved automatically waits here. Agent commission goes into each agent’s locked account automatically and is released into their wallet automatically every Wednesday at 12:00.</p>
        </div>
        {requests.data.length === 0 ? (
          <Empty>No requests waiting.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {requests.data.map((r) => (
              <RequestRow key={r.id} r={r} disabled={!writable} />
            ))}
          </ul>
        )}
        {decided.data.some((r) => r.status !== 'pending') && (
          <details className="border-t border-line px-4 py-2 text-sm">
            <summary className="cursor-pointer font-semibold">Answered requests</summary>
            <ul className="mt-2 space-y-1">
              {decided.data
                .filter((r) => r.status !== 'pending')
                .slice(0, 50)
                .map((r) => (
                  <li key={r.id}>
                    <span className={r.status === 'approved' ? 'font-semibold text-green-700' : 'font-semibold text-red-600'}>{r.status === 'approved' ? 'Approved' : 'Rejected'}</span> · {r.displayName} · {r.phone}
                    {r.rejectReason && <span className="text-muted"> · {r.rejectReason}</span>}
                  </li>
                ))}
            </ul>
          </details>
        )}
      </Card>
      <Card className="mb-4">
        <div className="border-b border-line px-4 py-3">
          <h2 className="font-bold">Commission levels by sign-ups {levels.enabled ? <span className="ml-1 rounded-full bg-green-600 px-2 py-0.5 text-xs text-white">On</span> : <span className="ml-1 rounded-full bg-gray-400 px-2 py-0.5 text-xs text-white">Off</span>}</h2>
          <p className="text-sm text-muted">
            Agents unlock higher percentages as their sign-ups grow: each agent earns the rates of the highest level they have reached, on new first deposits and tickets. While levels are on they replace each agent’s own plan below. Agents see their level and how many sign-ups unlock the next one (the maximum amounts are never shown to them).
          </p>
        </div>
        <AgentLevelsForm initial={levels} disabled={!writable} />
      </Card>
      <p className="mb-2 text-xs text-muted">Strongest first: highest agent account balance, then most earned, then most sign-ups.</p>
      <Card className="overflow-x-auto">
        {data.length === 0 ? (
          <Empty>No agents yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-3 py-2.5">#</th><th className="px-4 py-2.5">Agent</th><th className="px-4 py-2.5">Link code</th><th className="px-4 py-2.5">Clicks</th><th className="px-4 py-2.5">Sign ups</th><th className="px-4 py-2.5">{levels.enabled ? 'Own plan (not used while levels are on)' : 'Plan'}</th><th className="px-4 py-2.5">Earned</th><th className="px-4 py-2.5">Agent account</th><th className="px-4 py-2.5 text-right">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((a, i) => (
                <tr key={a.id} data-testid="agent-row">
                  <td className="px-3 py-2.5 align-top font-black tabular-nums text-muted">{i + 1}</td>
                  <td className="px-4 py-2.5"><span className="block font-semibold">{a.displayName}</span><span className="block text-xs tabular-nums text-muted">{a.phone}</span><span className="block text-xs text-muted">Since <LocalTime iso={a.createdAt} /></span>{a.userId && <Link href={`/users/${a.userId}`} className="text-xs font-semibold text-brand-600 hover:underline">Wallet &amp; account</Link>}</td>
                  <td className="px-4 py-2.5">
                    <form action={newAgentLink.bind(null, a.id)} className="flex items-center gap-2">
                      <span className="font-mono text-xs">/r/{a.code}</span>
                      <ActionButton disabled={!writable} title="Give this agent a new random link. The old link stops working.">New link</ActionButton>
                    </form>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{a.clicks}</td>
                  <td className="px-4 py-2.5 align-top"><AgentSignupsForm agentId={a.id} name={a.displayName} signups={a.signups} disabled={!writable} /></td>
                  <td className="px-4 py-2.5">
                    <form action={setAgentPlan.bind(null, a.id)} className="grid grid-cols-[auto_auto] items-center gap-x-1.5 gap-y-1 whitespace-nowrap text-xs">
                      <span className="text-muted">1st deposit</span>
                      <span className="flex items-center gap-1">
                        <input name="firstDepositPercent" type="number" min={0} max={100} step={0.01} defaultValue={a.firstDepositRateBp / 100} disabled={!writable} aria-label={`First deposit % for ${a.displayName}`} className="w-12 rounded border border-line px-1 py-0.5" />% max $
                        <input name="firstDepositCapUsd" type="number" min={0} step={0.01} defaultValue={a.firstDepositCapCents / 100} disabled={!writable} aria-label={`First deposit cap for ${a.displayName}`} className="w-12 rounded border border-line px-1 py-0.5" />
                      </span>
                      <span className="text-muted">Each ticket</span>
                      <span className="flex items-center gap-1">
                        <input name="ticketStakePercent" type="number" min={0} max={100} step={0.01} defaultValue={a.ticketStakeRateBp / 100} disabled={!writable} aria-label={`Ticket stake % for ${a.displayName}`} className="w-12 rounded border border-line px-1 py-0.5" />% max $
                        <input name="ticketCapUsd" type="number" min={0} step={0.01} defaultValue={a.ticketCapCents / 100} disabled={!writable} aria-label={`Ticket cap for ${a.displayName}`} className="w-12 rounded border border-line px-1 py-0.5" />
                        <ActionButton disabled={!writable}>Save</ActionButton>
                      </span>
                    </form>
                  </td>
                  <td className="px-4 py-2.5 font-semibold tabular-nums">{formatUsd(a.commissionCents)}</td>
                  <td className="px-4 py-2.5 align-top">
                    <AgentAdjustForm agentId={a.id} name={a.displayName} lockedCents={a.lockedCents} disabled={!writable} />
                    <Link href={`/agents/${a.id}/changes`} className="mt-1 block text-xs font-semibold text-brand-600 hover:underline">Manual changes</Link>
                  </td>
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

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiRequest, ApiError, type CompetitionBoard } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { formatProgress, METRIC_LABEL } from '../metric';
import { TargetForm } from './target-form';

export const metadata = { title: 'Competition standings' };

export default async function CompetitionBoardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  let board: CompetitionBoard;
  try {
    board = await apiRequest<CompetitionBoard>(`/agent-competitions/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const c = board.competition;
  return (
    <>
      <Link href="/agent-competitions" className="text-sm text-brand-700 hover:underline">← All competitions</Link>
      <PageHeader title={c.name} subtitle={`${METRIC_LABEL[c.metric]} · levels: ${c.tiers.map((t) => `${formatProgress(c.metric, t.target)} → ${formatUsd(t.rewardCents)}`).join(', ')}`} />
      <p className="-mt-3 mb-4 text-xs text-muted"><LocalTime iso={c.startsAt} /> – <LocalTime iso={c.endsAt} /></p>
      <Card className="mb-4 p-4">
        <TargetForm
          competitionId={c.id}
          money={c.metric === 'deposit_volume' || c.metric === 'stake_volume'}
          unit={METRIC_LABEL[c.metric].toLowerCase()}
          target={c.targetToBeat ?? null}
          required={Boolean(c.targetRequired)}
        />
        <p className="mt-2 text-xs text-muted">Agents see it as a marked &ldquo;🎯 Target to beat&rdquo; row on their leaderboard, not as an agent. Real agents keep their real positions.</p>
      </Card>
      <Card className="overflow-x-auto">
        {board.data.length === 0 ? (
          <Empty>No active agents.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">#</th><th className="px-4 py-2.5">Agent</th><th className="px-4 py-2.5">Progress</th><th className="px-4 py-2.5">Levels reached</th><th className="px-4 py-2.5 text-right">Bonus paid</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {board.data.map((r) => (
                <tr key={r.agentId}>
                  <td className="px-4 py-2.5 font-bold">{r.rank}</td>
                  <td className="px-4 py-2.5"><span className="block font-semibold">{r.displayName}</span><span className="font-mono text-xs text-muted">{r.code}</span></td>
                  <td className="px-4 py-2.5 tabular-nums">{formatProgress(c.metric, r.progress)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{r.levelsReached} / {c.tiers.length}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatUsd(r.bonusCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

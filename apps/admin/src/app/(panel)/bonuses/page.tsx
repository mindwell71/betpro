import Link from 'next/link';
import { apiRequest, canWrite, type BettingSettings, type Me } from '@/lib/api';
import { deleteBonusAction } from '../../actions';
import { DeleteButton } from '@/components/delete-button';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export const metadata = { title: 'Bonuses' };

interface Grant { id: number; userId: number; playerName: string | null; playerPhone: string; amountCents: number; remainingCents: number; status: 'active' | 'used' | 'expired' | 'cancelled' | 'converted'; source: string; expiresAt: string; createdAt: string; wageringRequiredCents?: number; wageredCents?: number }
const CLS = { active: 'bg-green-100 text-green-800', used: 'bg-gray-100 text-gray-700', expired: 'bg-amber-100 text-amber-800', cancelled: 'bg-red-100 text-red-700', converted: 'bg-blue-100 text-blue-800' } as const;

export default async function BonusesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const [me, list, settings] = await Promise.all([
    apiRequest<Me>('/me'),
    apiRequest<{ data: Grant[]; total: number; outstandingCents: number; page: number; pageSize: number }>(`/bonuses?page=${page}&pageSize=50`),
    apiRequest<{ betting: BettingSettings }>('/settings'),
  ]);
  const s = settings.betting;
  return (
    <>
      <PageHeader title="Bonuses" subtitle="Bonuses come only from promotions, with the same rules for every customer. They go to the bonus account, not the main balance; players use them on bonus tickets and winnings go to their main balance." />
      <p className="mb-3 rounded-lg bg-brand-50 px-3 py-2 text-sm">
        Staff cannot give a bonus to a chosen player. To reward customers, create a promotion: its rules apply to all customers. <Link href="/promotions" className="font-semibold text-brand-600 hover:underline">Promotions</Link>
      </p>
      <p className="mb-3 text-sm">
        Bonus ticket rules: <b>{s.bonusMinSelections}–{s.bonusMaxSelections}</b> selections, each <b>{(s.bonusMinSelectionOddsMilli / 1000).toFixed(2)}</b>+, total odds <b>{(s.bonusMinTotalOddsMilli / 1000).toFixed(2)}</b>+, max win <b>{s.bonusMaxWinCents > 0 ? formatUsd(s.bonusMaxWinCents) : 'no limit'}</b>{s.bonusBettingEnabled ? '' : ' (bonus tickets are switched off)'}. <Link href="/settings" className="font-semibold text-brand-600 hover:underline">Change rules</Link>
        <span className="block text-muted">Unused bonus money in players' bonus accounts: <b className="text-ink">{formatUsd(list.outstandingCents)}</b></span>
      </p>
      <Card className="overflow-x-auto">
        {list.data.length === 0 ? (
          <Empty>No bonuses given yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Given</th><th className="px-4 py-2.5">Player</th><th className="px-4 py-2.5">Bonus</th><th className="px-4 py-2.5">Left</th><th className="px-4 py-2.5">Wagering</th><th className="px-4 py-2.5">Expires</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5"></th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.map((g) => (
                <tr key={g.id}>
                  <td className="px-4 py-2.5 text-xs"><LocalTime iso={g.createdAt} /></td>
                  <td className="px-4 py-2.5"><Link href={`/users/${g.userId}`} className="font-semibold text-brand-600 hover:underline">{g.playerName ?? 'Player'}</Link><span className="block text-xs text-muted">{g.playerPhone}</span></td>
                  <td className="px-4 py-2.5"><b className="tabular-nums">{formatUsd(g.amountCents)}</b><span className="block max-w-56 truncate text-xs text-muted">{g.source}</span></td>
                  <td className="px-4 py-2.5 tabular-nums">{formatUsd(g.remainingCents)}</td>
                  <td className="px-4 py-2.5 text-xs tabular-nums">{g.wageringRequiredCents ? `${formatUsd(Math.min(g.wageredCents ?? 0, g.wageringRequiredCents))} / ${formatUsd(g.wageringRequiredCents)}` : '—'}</td>
                  <td className="px-4 py-2.5 text-xs"><LocalTime iso={g.expiresAt} /></td>
                  <td className="px-4 py-2.5"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${CLS[g.status]}`}>{g.status === 'converted' ? 'released' : g.status}</span></td>
                  <td className="px-4 py-2.5 text-right">{g.status === 'active' && <DeleteButton action={deleteBonusAction.bind(null, g.id)} disabled={!canWrite(me.role)} confirm={`Delete this bonus? The ${formatUsd(g.remainingCents)} left goes back to the company. Winnings already paid stay with the player.`} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => `/bonuses?page=${p}`} />
    </>
  );
}

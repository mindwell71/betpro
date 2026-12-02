import Link from 'next/link';
import { apiRequest, canWrite, type Me, type BettingSettings } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { GiveFreeSpinsForm } from '../bonuses/give-form';
import { cancelFreeSpinsAction } from '../../actions';

export const metadata = { title: 'Free spins' };

interface Spins { id: number; userId: number; playerName: string | null; playerPhone: string; game: string; spins: number; spinsLeft: number; spinValueCents: number; maxWinCents: number; status: 'available' | 'used' | 'expired' | 'cancelled'; source: string; expiresAt: string; createdAt: string }
const CLS = { available: 'bg-green-100 text-green-800', used: 'bg-gray-100 text-gray-700', expired: 'bg-amber-100 text-amber-800', cancelled: 'bg-red-100 text-red-700' } as const;

export default async function FreeSpinsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const [me, list, settings] = await Promise.all([
    apiRequest<Me>('/me'),
    apiRequest<{ data: Spins[]; total: number; page: number; pageSize: number }>(`/free-spins?page=${page}&pageSize=50`),
    apiRequest<{ betting: BettingSettings }>('/settings'),
  ]);
  const s = settings.betting;
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader title="Free spins" subtitle="Aviator free spins for players. They are played once Aviator is connected through your game provider (Spribe or an aggregator); until then players see them waiting in My bonuses." />
      <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
        Aviator is not connected yet. Free spins you give now are saved for players and can be played when it launches (before they expire). Winnings will go to the player&apos;s bonus account.
      </p>
      <Card className="mb-4 p-4">
        <h2 className="mb-3 font-bold">Give free spins</h2>
        {s.freeSpinsEnabled ? (
          <GiveFreeSpinsForm disabled={!writable} defaults={{ spinValueUsd: s.freeSpinValueCents / 100, expiryDays: s.freeSpinExpiryDays, maxSpins: s.freeSpinMaxSpins }} />
        ) : (
          <p className="text-sm text-muted">Free spins are switched off. <Link href="/settings" className="font-semibold text-brand-600 hover:underline">Turn them on in Betting settings</Link>.</p>
        )}
        <p className="mt-3 text-xs text-muted">
          Rules: up to {s.freeSpinMaxSpins} spins at a time, max win {s.freeSpinMaxWinCents > 0 ? formatUsd(s.freeSpinMaxWinCents) : 'no limit'} per batch. <Link href="/settings" className="font-semibold text-brand-600 hover:underline">Change rules</Link>
        </p>
      </Card>
      <Card className="overflow-x-auto">
        {list.data.length === 0 ? (
          <Empty>No free spins given yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Given</th><th className="px-4 py-2.5">Player</th><th className="px-4 py-2.5">Spins</th><th className="px-4 py-2.5">Max win</th><th className="px-4 py-2.5">Expires</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5" /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.map((f) => (
                <tr key={f.id}>
                  <td className="px-4 py-2.5 text-xs"><LocalTime iso={f.createdAt} /></td>
                  <td className="px-4 py-2.5"><Link href={`/users/${f.userId}`} className="font-semibold text-brand-600 hover:underline">{f.playerName ?? 'Player'}</Link><span className="block text-xs text-muted">{f.playerPhone}</span></td>
                  <td className="px-4 py-2.5">{f.spinsLeft}/{f.spins} × {formatUsd(f.spinValueCents)} <span className="block text-xs capitalize text-muted">{f.game} · {f.source}</span></td>
                  <td className="px-4 py-2.5 tabular-nums">{f.maxWinCents > 0 ? formatUsd(f.maxWinCents) : 'No limit'}</td>
                  <td className="px-4 py-2.5 text-xs"><LocalTime iso={f.expiresAt} /></td>
                  <td className="px-4 py-2.5"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${CLS[f.status]}`}>{f.status}</span></td>
                  <td className="px-4 py-2.5">
                    {f.status === 'available' && writable && (
                      <form action={cancelFreeSpinsAction.bind(null, f.id)}>
                        <button className="text-xs font-semibold text-red-600 hover:underline">Cancel</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => `/free-spins?page=${p}`} />
    </>
  );
}

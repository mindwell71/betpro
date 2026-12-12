import Link from 'next/link';
import { apiRequest, canWrite, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader } from '@/components/ui';
import { RewardsForm, type RewardSettingsValue } from './rewards-form';

export const metadata = { title: 'VIP & daily rewards' };

interface Report {
  totals: { vipCents: number; vipPayouts: number; streakCents: number; streakRewards: number };
  vip: { id: number; userId: number; name: string | null; phone: string; weekStart: string; level: string; stakesCents: number; amountCents: number; reward: string }[];
  streak: { id: number; userId: number; name: string | null; phone: string; day: string; streakDay: number; amountCents: number }[];
}

export default async function RewardsPage() {
  const [me, data] = await Promise.all([apiRequest<Me>('/me'), apiRequest<{ settings: RewardSettingsValue; report: Report }>('/rewards')]);
  const { settings, report } = data;
  const who = (r: { userId: number; name: string | null; phone: string }) => <Link href={`/users/${r.userId}`} className="font-semibold text-brand-700 hover:underline">{r.name ?? r.phone}</Link>;
  return (
    <>
      <PageHeader title="VIP & daily rewards" subtitle="Loyalty rewards paid from real betting: weekly VIP cashback and a daily streak of free bets. Both are off until you switch them on." />
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Card className="p-4"><p className="text-xs font-semibold text-muted">VIP cashback paid (all time)</p><p className="text-2xl font-black tabular-nums" data-testid="rewards-vip-total">{formatUsd(report.totals.vipCents)}</p><p className="text-xs text-muted">{report.totals.vipPayouts} payouts</p></Card>
        <Card className="p-4"><p className="text-xs font-semibold text-muted">Streak free bets given (all time)</p><p className="text-2xl font-black tabular-nums">{formatUsd(report.totals.streakCents)}</p><p className="text-xs text-muted">{report.totals.streakRewards} free bets</p></Card>
      </div>
      <Card className="mb-4 p-4">
        <RewardsForm initial={settings} disabled={!canWrite(me.role)} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="border-b border-line px-4 py-3 font-bold">Latest VIP cashback</h2>
          {report.vip.length === 0 ? <Empty>No VIP cashback paid yet.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {report.vip.map((r) => (
                <li key={r.id} className="flex justify-between gap-2 px-4 py-2"><span>{who(r)} · {r.level} · week of {r.weekStart} · staked {formatUsd(r.stakesCents)}</span><b className="tabular-nums">{formatUsd(r.amountCents)}{r.reward === 'free_bet' ? ' FB' : ''}</b></li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <h2 className="border-b border-line px-4 py-3 font-bold">Latest streak free bets</h2>
          {report.streak.length === 0 ? <Empty>No streak free bets given yet.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {report.streak.map((r) => (
                <li key={r.id} className="flex justify-between gap-2 px-4 py-2"><span>{who(r)} · day {r.streakDay} · {r.day}</span><b className="tabular-nums">{formatUsd(r.amountCents)}</b></li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

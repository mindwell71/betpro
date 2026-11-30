import Link from 'next/link';
import { Activity, CalendarClock, Radio, Star, Trophy, Store, ShieldCheck, Users, UserPlus } from 'lucide-react';
import { apiRequest, canWrite, type AuditRow, type Me, type Paged, type Stats } from '@/lib/api';
import { SyncPanel, type SyncStatus } from './sync-panel';
import { Card, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export const metadata = { title: 'Dashboard' };

async function health(): Promise<{ status: string; db: string } | null> {
  try {
    const res = await fetch(`${(process.env.API_INTERNAL_URL ?? 'http://localhost:4000').replace(/\/$/, '')}/api/health`, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    return (await res.json()) as { status: string; db: string };
  } catch {
    return null;
  }
}

export default async function Dashboard() {
  const [stats, audit, h, sync, me] = await Promise.all([
    apiRequest<Stats>('/stats'),
    apiRequest<Paged<AuditRow>>('/audit?pageSize=6'),
    health(),
    apiRequest<SyncStatus>('/sync'),
    apiRequest<Me>('/me'),
  ]);
  const tiles = [
    { label: 'Live now', value: stats.events.live, icon: Radio, tone: 'text-red-600 bg-red-50', href: '/matches?status=live' },
    { label: 'Upcoming matches', value: stats.events.scheduled, icon: CalendarClock, tone: 'text-blue-600 bg-blue-50', href: '/matches?status=scheduled' },
    { label: 'Top matches', value: stats.featuredEvents, icon: Star, tone: 'text-amber-600 bg-amber-50', href: '/matches' },
    { label: 'Open markets', value: stats.openMarkets, icon: Store, tone: 'text-green-700 bg-green-50', href: '/matches' },
    { label: 'Players', value: stats.players, icon: Users, tone: 'text-indigo-600 bg-indigo-50', href: '/users' },
    { label: 'New players (24h)', value: stats.newPlayers24h, icon: UserPlus, tone: 'text-pink-600 bg-pink-50', href: '/users' },
    { label: 'Active sports', value: stats.activeSports, icon: Trophy, tone: 'text-violet-600 bg-violet-50', href: '/sports' },
    { label: 'Active leagues', value: stats.activeCompetitions, icon: Activity, tone: 'text-cyan-700 bg-cyan-50', href: '/competitions' },
  ];
  const up = h?.status === 'ok';

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Overview of the sportsbook" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href}>
            <Card className="flex items-center gap-3 p-4 hover:border-brand-500">
              <span className={`grid size-10 place-items-center rounded-lg ${t.tone}`}><t.icon className="size-5" aria-hidden /></span>
              <span>
                <span className="block text-2xl font-bold tabular-nums">{t.value}</span>
                <span className="block text-xs text-muted">{t.label}</span>
              </span>
            </Card>
          </Link>
        ))}
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <SyncPanel s={sync} writable={canWrite(me.role)} />
        <Card className="p-4">
          <h2 className="font-bold">System status</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li className="flex justify-between"><span>API</span><span className={up ? 'font-semibold text-green-700' : 'font-semibold text-red-600'}>{h ? (up ? 'Online' : 'Degraded') : 'Unreachable'}</span></li>
            <li className="flex justify-between"><span>Database</span><span className={h?.db === 'up' ? 'font-semibold text-green-700' : 'font-semibold text-red-600'}>{h?.db === 'up' ? 'Online' : 'Down'}</span></li>
            <li className="flex justify-between"><span>Sports data feed</span><span className={`font-semibold ${sync.configured ? 'text-green-700' : 'text-amber-700'}`}>{sync.configured ? 'Connected' : 'Not connected'}</span></li>
            <li className="flex justify-between"><span>Active admins</span><span className="font-semibold">{stats.activeAdmins}</span></li>
          </ul>
          <p className="mt-3 flex items-start gap-1.5 text-xs text-muted"><ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Fixtures, odds and results are imported automatically by the worker.</p>
        </Card>

        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="font-bold">Recent activity</h2>
            <Link href="/audit" className="text-sm font-semibold text-brand-600">View all</Link>
          </div>
          <ul className="divide-y divide-line text-sm">
            {audit.data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5">
                <span className="font-mono text-xs text-muted"><LocalTime iso={r.createdAt} /></span>
                <span className="font-semibold">{r.action}</span>
                {r.entity && <span className="text-muted">{r.entity} #{r.entityId}</span>}
                <span className="ml-auto text-xs text-muted">{r.adminEmail ?? 'unknown'}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

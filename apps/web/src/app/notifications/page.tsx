import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BadgeDollarSign, Gift, Megaphone, Ticket, Wallet } from 'lucide-react';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { AppControls } from '@/components/app/app-controls';
import { MarkRead } from '@/components/app/mark-read';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Notifications', robots: PRIVATE_PAGE };

interface Item { id: number; kind: string; title: string; body: string; url: string | null; createdAt: string; unread: boolean }

const ICONS: Record<string, typeof Megaphone> = { broadcast: Megaphone, ticket_won: BadgeDollarSign, ticket_void: Ticket, ticket_refund: BadgeDollarSign, deposit: Wallet, withdrawal: Wallet, bonus: Gift, free_bet: Gift, free_spins: Gift };

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await getPlayer())) redirect('/login?next=/notifications');
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const r = await apiCall<{ data: Item[]; total: number; page: number; pageSize: number; unread: number }>(`/notifications?page=${page}&pageSize=20`, { token: (await getToken())! });
  const fmt = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }).format(new Date(iso));
  const pages = r.ok ? Math.ceil(r.data.total / r.data.pageSize) : 1;
  return (
    <div className="space-y-3 px-4 pt-4 lg:px-0 lg:pt-0">
      <h1 className="text-xl font-bold">Notifications</h1>
      {!r.ok ? (
        <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{r.message}</p>
      ) : r.data.data.length === 0 ? (
        <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">No notifications yet. Wins, deposits, bonuses and news from BetProStar will appear here.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-white ring-1 ring-line" aria-label="Notifications">
          {r.data.data.map((n) => {
            const Icon = ICONS[n.kind] ?? Megaphone;
            const inner = (
              <>
                <span className={`grid size-9 shrink-0 place-items-center rounded-full ${n.unread ? 'bg-brand-600 text-white' : 'bg-surface text-muted'}`}><Icon className="size-4.5" aria-hidden /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate ${n.unread ? 'font-bold' : 'font-semibold'}`}>{n.title}</span>
                    <time className="shrink-0 text-xs text-muted" dateTime={n.createdAt}>{fmt(n.createdAt)}</time>
                  </span>
                  <span className="block text-sm text-muted">{n.body}</span>
                </span>
                {n.unread && <span className="sr-only">Unread</span>}
              </>
            );
            return (
              <li key={n.id} className={n.unread ? 'bg-brand-50/50' : ''}>
                {n.url ? <Link href={n.url} className="flex gap-3 px-4 py-3 hover:bg-surface">{inner}</Link> : <div className="flex gap-3 px-4 py-3">{inner}</div>}
              </li>
            );
          })}
        </ul>
      )}
      {pages > 1 && (
        <nav className="flex justify-between text-sm" aria-label="Pages">
          {page > 1 ? <Link href={`/notifications?page=${page - 1}`} className="font-semibold text-brand-600">← Newer</Link> : <span />}
          {page < pages && <Link href={`/notifications?page=${page + 1}`} className="font-semibold text-brand-600">Older →</Link>}
        </nav>
      )}
      <div id="app"><AppControls signedIn /></div>
      <MarkRead when={r.ok && r.data.unread > 0} />
    </div>
  );
}

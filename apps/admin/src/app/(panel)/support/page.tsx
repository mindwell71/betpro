import Link from 'next/link';
import { apiRequest, type SupportThread } from '@/lib/api';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { AutoRefresh } from '@/components/auto-refresh';

export const metadata = { title: 'Support inbox' };

const TABS = [['open', 'Open'], ['closed', 'Closed'], ['all', 'All']] as const;

export default async function SupportInbox({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const status = TABS.some(([s]) => s === sp.status) ? sp.status! : 'open';
  const { data } = await apiRequest<{ data: SupportThread[] }>(`/chat/support?status=${status}`);
  return (
    <>
      <AutoRefresh seconds={10} />
      <PageHeader title="Support inbox" subtitle="Players write to BetProStar Support from the headset button on the site. Reply with text or a picture you can draw arrows on." />
      <nav className="mb-3 flex gap-1.5" aria-label="Status">
        {TABS.map(([s, label]) => (
          <Link key={s} href={`/support?status=${s}`} aria-current={s === status ? 'page' : undefined} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${s === status ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}>{label}</Link>
        ))}
      </nav>
      <Card className="overflow-hidden">
        {data.length === 0 ? (
          <Empty>No conversations here.</Empty>
        ) : (
          <ul className="divide-y divide-line" aria-label="Conversations">
            {data.map((t) => (
              <li key={t.id}>
                <Link href={`/support/${t.id}`} className={`flex items-center gap-3 px-4 py-3 hover:bg-surface ${t.unread ? 'bg-brand-50/60' : ''}`}>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`truncate ${t.unread ? 'font-bold' : 'font-semibold'}`}>{t.player.fullName ?? 'Player'} <span className="text-xs font-normal tabular-nums text-muted">{t.player.phone}</span></span>
                      <span className="shrink-0 text-xs text-muted">{t.lastMessageAt && <LocalTime iso={t.lastMessageAt} />}</span>
                    </span>
                    <span className="block truncate text-sm text-muted">{t.lastFromStaff ? 'You: ' : ''}{t.preview}</span>
                  </span>
                  {t.unread > 0 && <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">{t.unread}</span>}
                  {t.status === 'closed' && <span className="rounded bg-gray-100 px-1.5 text-xs text-muted">closed</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

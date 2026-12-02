import Link from 'next/link';
import { apiCall, getToken } from '@/lib/auth';
import { ChatSettings } from '@/components/chat/chat-settings';
import type { ChatSummary } from '@/components/chat/types';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Messages', robots: PRIVATE_PAGE };

export default async function MessagesPage() {
  const token = (await getToken())!;
  const [summary, blocks] = await Promise.all([apiCall<ChatSummary>('/chat/summary', { token }), apiCall<{ data: { userId: number; displayName: string }[] }>('/chat/blocks', { token })]);
  if (!summary.ok) return <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{summary.message}</p>;
  const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '');
  return (
    <>
      {summary.data.direct.length === 0 ? (
        <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">
          No private chats yet. In the <Link href="/chat" className="font-semibold text-brand-600">group chat</Link>, tap ⋮ next to someone’s message and choose “Message privately”.
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-white ring-1 ring-line" aria-label="Private chats">
          {summary.data.direct.map((d) => (
            <li key={d.id}>
              <Link href={`/chat/messages/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-50 font-bold text-brand-700" aria-hidden>{d.other.displayName.charAt(0).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate ${d.unread ? 'font-bold' : 'font-semibold'}`}>{d.other.displayName}</span>
                    <span className="shrink-0 text-xs text-muted">{when(d.lastMessageAt)}</span>
                  </span>
                  <span className="block truncate text-sm text-muted">{d.lastMine ? 'You: ' : ''}{d.preview}</span>
                </span>
                {d.unread > 0 && <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">{d.unread}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <ChatSettings groupPush={summary.data.me.groupPush} blocked={blocks.ok ? blocks.data.data : []} />
    </>
  );
}

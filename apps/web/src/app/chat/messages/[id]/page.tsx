import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { ChatRoom } from '@/components/chat/chat-room';
import { loadRoom } from '../../load';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Private chat', robots: PRIVATE_PAGE };

export default async function DirectChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const { room, summary } = await loadRoom(`/chat/conversations/${id}`);
  if (!room.ok) {
    if (room.status === 404) notFound();
    return <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{room.message}</p>;
  }
  if (room.data.kind !== 'direct') notFound();
  const unread = summary.ok ? (summary.data.direct.find((d) => d.id === room.data.conversationId)?.unread ?? 0) : 0;
  return (
    <>
      <div className="flex items-center gap-2 px-1">
        <Link href="/chat/messages" aria-label="Back to messages" className="grid size-8 place-items-center rounded-lg hover:bg-white"><ChevronLeft className="size-5" /></Link>
        <h1 className="font-bold">{room.data.other?.displayName ?? 'Private chat'}</h1>
      </div>
      <ChatRoom
        source={String(room.data.conversationId)}
        conversationId={room.data.conversationId}
        kind="direct"
        initial={room.data.data}
        initialHasMore={room.data.hasMore}
        writeProblem={summary.ok ? summary.data.me.writeProblem : null}
        unreadHere={unread}
        emptyText="Say hello! Only the two of you can see this chat."
        placeholder={`Message ${room.data.other?.displayName ?? ''}`.trim()}
      />
    </>
  );
}

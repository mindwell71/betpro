import { ChatRoom } from '@/components/chat/chat-room';
import { loadRoom } from './load';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Group chat', robots: PRIVATE_PAGE };

export default async function GroupChatPage() {
  const { room, summary } = await loadRoom('/chat/group');
  if (!room.ok || !summary.ok) return <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{room.ok ? (summary as { message: string }).message : room.message}</p>;
  return (
    <>
      <p className="px-1 text-xs text-muted">Everyone on BetProStar can read this chat. Be friendly. Never share your password, codes or money details.</p>
      <ChatRoom
        source="group"
        conversationId={room.data.conversationId}
        kind="group"
        initial={room.data.data}
        initialHasMore={room.data.hasMore}
        writeProblem={summary.data.me.writeProblem}
        unreadHere={summary.data.group.unread}
        emptyText="No messages yet. Say hello!"
        placeholder="Message the group"
      />
    </>
  );
}

import { ChatRoom } from '@/components/chat/chat-room';
import { loadRoom } from '../load';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Support', robots: PRIVATE_PAGE };

export default async function SupportChatPage() {
  const { room, summary } = await loadRoom('/chat/support');
  if (!room.ok || !summary.ok) return <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{room.ok ? (summary as { message: string }).message : room.message}</p>;
  // Support stays open to players who are muted or banned from the group chat.
  const problem = summary.data.me.writeProblem?.startsWith('Only verified') ? summary.data.me.writeProblem : null;
  return (
    <>
      <p className="px-1 text-xs text-muted">Chat with the BetProStar team. You can send a picture or screenshot and draw arrows on it to show us exactly what you mean.</p>
      <ChatRoom
        source="support"
        conversationId={room.data.conversationId}
        kind="support"
        initial={room.data.data}
        initialHasMore={room.data.hasMore}
        writeProblem={problem}
        unreadHere={summary.data.support.unread}
        emptyText="How can we help? Send us a message."
        placeholder="Message BetProStar Support"
      />
    </>
  );
}

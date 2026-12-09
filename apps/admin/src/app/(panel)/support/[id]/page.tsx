import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiRequest, ApiError, canWrite, type Me, type StaffChatMessage } from '@/lib/api';
import { setAssistantPausedAction, setSupportStatusAction } from '../../../actions';
import { ActionButton } from '@/components/action-button';
import { AutoRefresh } from '@/components/auto-refresh';
import { SupportThread } from '../thread';

export const metadata = { title: 'Support chat' };

export default async function SupportChat({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  let r: { conversation: { id: number; status: string; supportUserId: number; assistantPaused?: boolean }; data: StaffChatMessage[] };
  try {
    r = await apiRequest(`/chat/support/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const me = await apiRequest<Me>('/me');
  const player = r.data.find((m) => m.player)?.player;
  const closed = r.conversation.status === 'closed';
  return (
    <>
      <AutoRefresh seconds={5} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/support" className="text-sm text-brand-700 hover:underline">← Support inbox</Link>
          <h1 className="text-xl font-bold">
            {player?.fullName ?? 'Player'} <Link href={`/users/${r.conversation.supportUserId}`} className="text-sm font-normal tabular-nums text-brand-700 hover:underline">{player?.phone ?? 'View player'}</Link>
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.conversation.assistantPaused ? 'bg-gray-100 text-gray-700' : 'bg-violet-100 text-violet-800'}`} data-testid="assistant-state">
            {r.conversation.assistantPaused ? 'AI assistant paused: your team answers' : 'AI assistant answering'}
          </span>
          <form action={setAssistantPausedAction.bind(null, r.conversation.id, !r.conversation.assistantPaused)}>
            <ActionButton disabled={!canWrite(me.role)} title="The AI assistant (if switched on in Keys & integrations) answers when not paused. It pauses by itself when someone from the team replies or when it hands the chat over.">
              {r.conversation.assistantPaused ? 'Let AI answer again' : 'Take over from AI'}
            </ActionButton>
          </form>
          <form action={setSupportStatusAction.bind(null, r.conversation.id, closed ? 'open' : 'closed')}>
            <ActionButton disabled={!canWrite(me.role)}>{closed ? 'Reopen' : 'Mark as solved'}</ActionButton>
          </form>
        </div>
      </div>
      <SupportThread conversationId={r.conversation.id} messages={r.data} writable={canWrite(me.role)} />
    </>
  );
}

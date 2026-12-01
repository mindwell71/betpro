import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiRequest, ApiError, canWrite, type Me, type StaffChatMessage } from '@/lib/api';
import { setSupportStatusAction } from '../../../actions';
import { ActionButton } from '@/components/action-button';
import { AutoRefresh } from '@/components/auto-refresh';
import { SupportThread } from '../thread';

export const metadata = { title: 'Support chat' };

export default async function SupportChat({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  let r: { conversation: { id: number; status: string; supportUserId: number }; data: StaffChatMessage[] };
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
        <form action={setSupportStatusAction.bind(null, r.conversation.id, closed ? 'open' : 'closed')}>
          <ActionButton disabled={!canWrite(me.role)}>{closed ? 'Reopen' : 'Mark as solved'}</ActionButton>
        </form>
      </div>
      <SupportThread conversationId={r.conversation.id} messages={r.data} writable={canWrite(me.role)} />
    </>
  );
}

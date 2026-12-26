import Link from 'next/link';
import { apiRequest, canWrite, type ChatReport, type Me, type StaffChatMessage } from '@/lib/api';
import { deleteChatMessageAction, moderateChatPlayerAction, resolveReportAction } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { BASE_PATH } from '@/lib/base-path';

export const metadata = { title: 'Chat moderation' };

function PlayerTools({ userId, mutedUntil, banned, disabled }: { userId: number; mutedUntil: string | null; banned: boolean; disabled: boolean }) {
  const muted = mutedUntil !== null && new Date(mutedUntil) > new Date();
  return (
    <span className="inline-flex flex-wrap gap-1">
      {muted ? (
        <form action={moderateChatPlayerAction.bind(null, userId, { mutedHours: 0 })}><ActionButton disabled={disabled}>Unmute</ActionButton></form>
      ) : (
        <>
          <form action={moderateChatPlayerAction.bind(null, userId, { mutedHours: 24 })}><ActionButton disabled={disabled}>Mute 24h</ActionButton></form>
          <form action={moderateChatPlayerAction.bind(null, userId, { mutedHours: 24 * 7 })}><ActionButton disabled={disabled}>Mute 7 days</ActionButton></form>
        </>
      )}
      <form action={moderateChatPlayerAction.bind(null, userId, { banned: !banned })}>
        <ActionButton variant={banned ? 'default' : 'danger'} disabled={disabled}>{banned ? 'Unban' : 'Ban from chat'}</ActionButton>
      </form>
    </span>
  );
}

export default async function ChatModeration() {
  const [me, reports, group] = await Promise.all([
    apiRequest<Me>('/me'),
    apiRequest<{ data: ChatReport[] }>('/chat/reports?status=open'),
    apiRequest<{ data: StaffChatMessage[] }>('/chat/group'),
  ]);
  const w = canWrite(me.role);
  const CHAT = { group: 'Group chat', direct: 'Private chat', support: 'Support' } as const;
  return (
    <>
      <PageHeader title="Chat moderation" subtitle="Reports from players, and the latest group chat messages. Removing a message hides it for everyone immediately. Muted or banned players can still write to support." />
      <h2 className="mb-2 font-bold">Reported messages ({reports.data.length})</h2>
      <Card className="mb-6 overflow-x-auto">
        {reports.data.length === 0 ? (
          <Empty>No open reports.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Message</th><th className="px-4 py-2.5">Sender</th><th className="px-4 py-2.5">Reported by</th><th className="px-4 py-2.5 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {reports.data.map((r) => (
                <tr key={r.id}>
                  <td className="max-w-md px-4 py-2.5">
                    <span className="block text-xs text-muted">{CHAT[r.message.chat]} · <LocalTime iso={r.message.createdAt} /></span>
                    {r.message.removed ? <em className="text-muted">Already removed</em> : <span className="whitespace-pre-wrap break-words">{r.message.body}</span>}
                    {r.message.imageId && <a href={`${BASE_PATH}/chat/image/${r.message.imageId}`} target="_blank" rel="noreferrer" className="block text-xs font-semibold text-brand-700 hover:underline">Open picture</a>}
                  </td>
                  <td className="px-4 py-2.5">
                    {r.sender ? (
                      <>
                        <Link href={`/users/${r.sender.userId}`} className="block font-semibold hover:underline">{r.sender.fullName ?? 'Player'}</Link>
                        <span className="block text-xs tabular-nums text-muted">{r.sender.phone}</span>
                        <span className="mt-1 block"><PlayerTools userId={r.sender.userId} mutedUntil={r.sender.mutedUntil} banned={r.sender.banned} disabled={!w} /></span>
                      </>
                    ) : 'Staff'}
                  </td>
                  <td className="px-4 py-2.5 text-xs">{r.reporter.displayName}{r.reason && <span className="block text-muted">“{r.reason}”</span>}</td>
                  <td className="px-4 py-2.5 text-right">
                    <span className="inline-flex gap-1">
                      <form action={resolveReportAction.bind(null, r.id, 'delete')}><ActionButton variant="danger" disabled={!w}>Remove message</ActionButton></form>
                      <form action={resolveReportAction.bind(null, r.id, 'dismiss')}><ActionButton disabled={!w}>Dismiss</ActionButton></form>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <h2 className="mb-2 font-bold">Latest group chat messages</h2>
      <Card className="overflow-x-auto">
        {group.data.length === 0 ? (
          <Empty>No group messages yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <tbody className="divide-y divide-line">
              {[...group.data].reverse().map((m) => (
                <tr key={m.id} className={m.removed ? 'opacity-50' : ''}>
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-muted"><LocalTime iso={m.createdAt} /></td>
                  <td className="px-4 py-2">
                    {m.player ? <Link href={`/users/${m.player.userId}`} className="font-semibold hover:underline">{m.player.fullName ?? m.player.displayName}</Link> : <b>BetProStar Support</b>}
                    {m.player && <span className="ml-1 text-xs tabular-nums text-muted">{m.player.phone}</span>}
                  </td>
                  <td className="max-w-md px-4 py-2">
                    {m.replyTo && !m.removed && (
                      <span className="mb-1 block border-l-4 border-brand-600 bg-surface px-2 py-0.5 text-xs" data-testid="staff-chat-quote">
                        <b className="text-brand-700">↩ {m.replyTo.senderName || 'Reply'}</b> <span className="text-muted">{m.replyTo.text}</span>
                      </span>
                    )}
                    {m.removed ? <em>Deleted for everyone</em> : <span className="whitespace-pre-wrap break-words">{m.body}</span>}
                    {m.image && !m.removed && <a href={`${BASE_PATH}/chat/image/${m.image.id}`} target="_blank" rel="noreferrer" className="ml-1 text-xs font-semibold text-brand-700 hover:underline">Picture</a>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <span className="inline-flex flex-wrap justify-end gap-1">
                      {!m.removed && <form action={deleteChatMessageAction.bind(null, m.id)}><ActionButton variant="danger" disabled={!w}>Delete for everyone</ActionButton></form>}
                      {m.player && <PlayerTools userId={m.player.userId} mutedUntil={m.player.mutedUntil} banned={m.player.banned} disabled={!w} />}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

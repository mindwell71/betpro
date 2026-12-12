import { apiRequest, canWrite, type BroadcastsPage, type Me } from '@/lib/api';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { BroadcastForm } from './broadcast-form';
import { deleteBroadcastAction } from '../../actions';
import { DeleteButton } from '@/components/delete-button';

export const metadata = { title: 'Notifications' };

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const [me, list] = await Promise.all([apiRequest<Me>('/me'), apiRequest<BroadcastsPage>(`/notifications?page=${page}&pageSize=20`)]);
  return (
    <>
      <PageHeader title="Notifications" subtitle="Send a message to every player at once. It appears on their Notifications page and, if they allowed it, pops up on their phone or computer." />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><p className="text-xs uppercase text-muted">Push notifications</p><p className="text-xl font-bold">{list.pushEnabled ? 'On' : 'Not set up'}</p></Card>
        <Card className="p-4"><p className="text-xs uppercase text-muted">Players with notifications on</p><p className="text-xl font-bold">{list.playersWithPush}</p></Card>
        <Card className="p-4"><p className="text-xs uppercase text-muted">Devices</p><p className="text-xl font-bold">{list.devices}</p></Card>
      </div>
      <Card className="mb-4 p-4">
        <h2 className="mb-3 font-bold">New message to all players</h2>
        <BroadcastForm disabled={!canWrite(me.role)} pushEnabled={list.pushEnabled} />
      </Card>
      <Card className="overflow-x-auto">
        {list.data.length === 0 ? (
          <Empty>No messages sent yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">Sent</th><th className="px-4 py-2.5">Message</th><th className="px-4 py-2.5">Link</th><th className="px-4 py-2.5 text-right">Push delivered</th><th className="px-4 py-2.5"></th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.map((n) => (
                <tr key={n.id}>
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted"><LocalTime iso={n.createdAt} /></td>
                  <td className="max-w-md px-4 py-2.5"><span className="block font-semibold">{n.title}</span><span className="text-xs text-muted">{n.body}</span></td>
                  <td className="px-4 py-2.5 font-mono text-xs">{n.url ?? '—'}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{n.pushRequested ? `${n.pushSent} sent · ${n.pushFailed} failed` : 'Not sent as push'}</td>
                  <td className="px-4 py-2.5 text-right"><DeleteButton action={deleteBroadcastAction.bind(null, n.id)} disabled={!canWrite(me.role)} confirm={`Delete the message "${n.title}"? It is removed from every player's Notifications page (push messages already shown on phones can't be taken back).`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => `/notifications?page=${p}`} />
    </>
  );
}

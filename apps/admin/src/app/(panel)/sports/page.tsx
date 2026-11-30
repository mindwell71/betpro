import { apiRequest, canWrite, type AdminSport, type Me } from '@/lib/api';
import { setSportActive, setSportOrder } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, PageHeader } from '@/components/ui';

export const metadata = { title: 'Sports' };

export default async function SportsPage() {
  const [me, { data }] = await Promise.all([apiRequest<Me>('/me'), apiRequest<{ data: AdminSport[] }>('/sports')]);
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader title="Sports" subtitle="Hide a sport to remove it (and its matches) from the website. Lower order shows first." />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
            <tr><th className="px-4 py-2.5">Sport</th><th className="px-4 py-2.5">Matches</th><th className="px-4 py-2.5">Order</th><th className="px-4 py-2.5">On website</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-2.5 font-semibold">{s.name} <span className="font-normal text-muted">/{s.slug}</span></td>
                <td className="px-4 py-2.5 tabular-nums">{s.eventCount}</td>
                <td className="px-4 py-2.5">
                  <form action={setSportOrder.bind(null, s.id)} className="flex items-center gap-1.5">
                    <input name="sortOrder" type="number" min={0} max={1000} defaultValue={s.sortOrder} disabled={!writable} aria-label={`Order for ${s.name}`} className="w-16 rounded-md border border-line px-2 py-1 text-sm" />
                    <ActionButton disabled={!writable}>Save</ActionButton>
                  </form>
                </td>
                <td className="px-4 py-2.5">
                  <form action={setSportActive.bind(null, s.id, !s.active)} className="flex items-center gap-2">
                    <span className={`text-xs font-semibold ${s.active ? 'text-green-700' : 'text-muted'}`}>{s.active ? 'Visible' : 'Hidden'}</span>
                    <ActionButton variant={s.active ? 'danger' : 'default'} disabled={!writable}>{s.active ? 'Hide' : 'Show'}</ActionButton>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

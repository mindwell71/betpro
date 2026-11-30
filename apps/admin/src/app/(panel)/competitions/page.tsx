import { apiRequest, canWrite, type AdminCompetition, type Me } from '@/lib/api';
import { setCompetitionActive } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, Empty, PageHeader } from '@/components/ui';

export const metadata = { title: 'Leagues' };

export default async function CompetitionsPage() {
  const [me, { data }] = await Promise.all([apiRequest<Me>('/me'), apiRequest<{ data: AdminCompetition[] }>('/competitions')]);
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader title="Leagues" subtitle="Hide a league to remove its matches from the website." />
      <Card className="overflow-x-auto">
        {data.length === 0 ? (
          <Empty>No leagues yet. They are created automatically by the sports data feed.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-2.5">League</th><th className="px-4 py-2.5">Sport</th><th className="px-4 py-2.5">Matches</th><th className="px-4 py-2.5">On website</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2.5"><span className="font-semibold">{c.name}</span>{c.countryName && <span className="block text-xs text-muted">{c.countryName}</span>}</td>
                  <td className="px-4 py-2.5">{c.sportName}</td>
                  <td className="px-4 py-2.5 tabular-nums">{c.eventCount}</td>
                  <td className="px-4 py-2.5">
                    <form action={setCompetitionActive.bind(null, c.id, !c.active)} className="flex items-center gap-2">
                      <span className={`text-xs font-semibold ${c.active ? 'text-green-700' : 'text-muted'}`}>{c.active ? 'Visible' : 'Hidden'}</span>
                      <ActionButton variant={c.active ? 'danger' : 'default'} disabled={!writable}>{c.active ? 'Hide' : 'Show'}</ActionButton>
                    </form>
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

import { apiRequest, type AuditRow, type Paged } from '@/lib/api';
import { Card, PageHeader, Pagination } from '@/components/ui';
import { LocalTime } from '@/components/local-time';

export const metadata = { title: 'Audit log' };

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const list = await apiRequest<Paged<AuditRow>>(`/audit?page=${page}&pageSize=50`);
  return (
    <>
      <PageHeader title="Audit log" subtitle="Every sign-in and change made in the back office. Entries cannot be edited or deleted here." />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
            <tr><th className="px-4 py-2.5">Time</th><th className="px-4 py-2.5">Who</th><th className="px-4 py-2.5">Action</th><th className="px-4 py-2.5">Target</th><th className="px-4 py-2.5">Details</th><th className="px-4 py-2.5">IP</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {list.data.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-4 py-2"><LocalTime iso={r.createdAt} /></td>
                <td className="px-4 py-2">{r.adminEmail ?? <span className="text-muted">—</span>}</td>
                <td className="px-4 py-2 font-semibold">{r.action}</td>
                <td className="px-4 py-2">{r.entity ? `${r.entity} #${r.entityId}` : '—'}</td>
                <td className="max-w-64 truncate px-4 py-2 font-mono text-xs text-muted">{r.details ? JSON.stringify(r.details) : ''}</td>
                <td className="px-4 py-2 font-mono text-xs text-muted">{r.ip ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => `/audit?page=${p}`} />
    </>
  );
}

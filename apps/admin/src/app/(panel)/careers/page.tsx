import Link from 'next/link';
import { EXPERIENCE_LEVELS, JOB_POSITIONS, SALARY_BANDS, labelOf } from '@betpro/shared';
import { apiRequest, type Me } from '@/lib/api';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { STATUS_STYLE, type JobApp } from './shared';

export const metadata = { title: 'Job applications' };

type Status = JobApp['status'];
const TABS: { key: Status | 'all'; label: string }[] = [
  { key: 'new', label: 'New' },
  { key: 'shortlisted', label: 'Shortlisted' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'all', label: 'All' },
];

export default async function CareersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await apiRequest<Me>('/me');
  if (me.role !== 'owner') {
    return (
      <>
        <PageHeader title="Job applications" />
        <Card className="p-6 text-sm">Only the owner can see job applications.</Card>
      </>
    );
  }
  const sp = await searchParams;
  const tab = (TABS.find((t) => t.key === sp.status)?.key ?? 'new') as Status | 'all';
  const q = (sp.q ?? '').slice(0, 60);
  const position = JOB_POSITIONS.some((p) => p.key === sp.position) ? sp.position! : '';
  const qs = new URLSearchParams({ status: tab, ...(q ? { q } : {}), ...(position ? { position } : {}) });
  const list = await apiRequest<{ data: JobApp[]; counts: Record<Status, number> }>(`/jobs?${qs}`);
  return (
    <>
      <PageHeader title="Job applications" subtitle="People who applied for work on the website. Open one to see their answers, CV, ID and pictures, then shortlist, reject or approve. Approving creates their staff login with the sections you choose." />
      <div className="mb-3 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link key={t.key} href={`/careers?status=${t.key}`} className={`rounded-full border px-3 py-1 text-sm font-semibold ${t.key === tab ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white'}`}>
            {t.label}
            {t.key !== 'all' && <span className="ml-1 opacity-75">({list.counts[t.key] ?? 0})</span>}
          </Link>
        ))}
      </div>
      <form className="mb-4 flex flex-wrap gap-2" action="/admin/careers">
        <input type="hidden" name="status" value={tab} />
        <input name="q" defaultValue={q} placeholder="Name, phone, email or province" aria-label="Search applications" className="min-w-56 flex-1 rounded-lg border border-line px-3 py-2 text-sm" />
        <select name="position" defaultValue={position} aria-label="Job" className="rounded-lg border border-line px-3 py-2 text-sm">
          <option value="">All jobs</option>
          {JOB_POSITIONS.map((p) => (
            <option key={p.key} value={p.key}>{p.label}</option>
          ))}
        </select>
        <button className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Search</button>
      </form>
      {list.data.length === 0 ? (
        <Empty>No applications here.</Empty>
      ) : (
        <div className="space-y-2">
          {list.data.map((a) => (
            <Link key={a.id} href={`/careers/${a.id}`} data-testid="job-application" className="block rounded-xl border border-line bg-white p-4 hover:border-brand-500">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">
                  {a.fullName} <span className="font-normal text-muted">· {labelOf(JOB_POSITIONS, a.position)}</span>
                </p>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold capitalize ${STATUS_STYLE[a.status]}`}>{a.status}</span>
              </div>
              <p className="mt-1 text-sm text-muted">
                {a.phone} · {a.province}, {a.country} · {labelOf(SALARY_BANDS, a.salaryBand)} a month · {labelOf(EXPERIENCE_LEVELS, a.experienceLevel)} · {a.whatsappChannels} WhatsApp channel{a.whatsappChannels === 1 ? '' : 's'} · <LocalTime iso={a.createdAt} />
              </p>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

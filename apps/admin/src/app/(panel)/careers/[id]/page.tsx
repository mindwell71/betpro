import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EXPERIENCE_LEVELS, JOB_POSITIONS, KNOWS_US, SALARY_BANDS, labelOf } from '@betpro/shared';
import { apiRequest, ApiError, type Me } from '@/lib/api';
import { Card, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { STATUS_STYLE, type JobApp } from '../shared';
import { JobDecision, JobNote } from './job-actions';

export const metadata = { title: 'Job application' };

interface Detail extends JobApp {
  files: { id: string; kind: 'cv' | 'id' | 'passport' | 'photo'; mime: string; bytes: number }[];
  player: { id: number; phone: string; status: string; createdAt: string } | null;
  staff: { id: number; email: string; active: boolean } | null;
  others: { id: number; status: string; createdAt: string }[];
}
const KIND_LABEL = { cv: 'CV', id: 'National ID', passport: 'Passport', photo: 'Picture' } as const;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[10rem_1fr] gap-2 border-t border-line py-2 text-sm first:border-t-0">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words font-medium">{children}</dd>
    </div>
  );
}

export default async function JobApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await apiRequest<Me>('/me');
  if (me.role !== 'owner') return <Card className="p-6 text-sm">Only the owner can see job applications.</Card>;
  const { id } = await params;
  let a: Detail;
  try {
    a = await apiRequest<Detail>(`/jobs/${Number(id) || 0}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/careers" className="text-brand-600 hover:underline">← Job applications</Link></p>
      <PageHeader title={a.fullName} subtitle={labelOf(JOB_POSITIONS, a.position)}>
        <span className={`rounded-full px-3 py-1 text-sm font-bold capitalize ${STATUS_STYLE[a.status]}`} data-testid="job-status">{a.status}</span>
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="mb-2 font-bold">Answers</h2>
            <dl>
              <Row label="Applied"><LocalTime iso={a.createdAt} /></Row>
              <Row label="Job">{labelOf(JOB_POSITIONS, a.position)}</Row>
              <Row label="Phone">
                <a href={`tel:${a.phone}`} className="text-brand-600 underline">{a.phone}</a>
                {a.player && <Link href={`/users/${a.player.id}`} className="ml-2 text-xs text-brand-600 underline">player account</Link>}
              </Row>
              <Row label="Email"><a href={`mailto:${a.email}`} className="text-brand-600 underline">{a.email}</a></Row>
              <Row label="Lives in">{[a.town, a.province, a.country].filter(Boolean).join(', ')}</Row>
              <Row label="Expected salary">{labelOf(SALARY_BANDS, a.salaryBand)} a month</Row>
              <Row label="Experience">{labelOf(EXPERIENCE_LEVELS, a.experienceLevel)}</Row>
              <Row label="Knows BetProStar">{labelOf(KNOWS_US, a.knowsUs)}</Row>
              <Row label="WhatsApp">{a.whatsappChannels} channel{a.whatsappChannels === 1 ? '' : 's'}/groups{a.whatsappFollowers != null ? ` · about ${a.whatsappFollowers.toLocaleString('en-US')} followers` : ''}</Row>
              <Row label="About their experience"><span className="whitespace-pre-line font-normal">{a.experience}</span></Row>
              <Row label="How they will support us"><span className="whitespace-pre-line font-normal">{a.supportPlan}</span></Row>
              {a.decisionReason && <Row label="Reason given">{a.decisionReason}</Row>}
              {a.staff && <Row label="Staff login">{a.staff.email} {a.staff.active ? '' : '(blocked)'} · <Link href="/staff" className="text-brand-600 underline">Staff & roles</Link></Row>}
              {a.others.length > 0 && <Row label="Earlier applications">{a.others.map((o) => <Link key={o.id} href={`/careers/${o.id}`} className="mr-2 text-brand-600 underline">#{o.id} ({o.status})</Link>)}</Row>}
            </dl>
          </Card>
          <Card className="p-4">
            <h2 className="mb-3 font-bold">Documents ({a.files.length})</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {a.files.map((f) => {
                const href = `/admin/careers/file/${f.id}`;
                return (
                  <div key={f.id} data-testid="job-file" className="overflow-hidden rounded-lg border border-line">
                    <p className="flex items-center justify-between bg-surface px-3 py-1.5 text-xs font-bold uppercase">
                      {KIND_LABEL[f.kind]}
                      <a href={href} target="_blank" rel="noopener" className="font-semibold normal-case text-brand-600 underline">Open full size</a>
                    </p>
                    {f.mime === 'application/pdf' ? (
                      <a href={href} target="_blank" rel="noopener" className="flex h-40 items-center justify-center gap-2 text-sm font-semibold text-brand-600">📄 Open PDF ({Math.ceil(f.bytes / 1024)} KB)</a>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <a href={href} target="_blank" rel="noopener"><img src={href} alt={`${KIND_LABEL[f.kind]} of ${a.fullName}`} className="h-56 w-full bg-surface object-contain" /></a>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
        <div className="space-y-4">
          <JobDecision id={a.id} status={a.status} email={a.email} fullName={a.fullName} position={a.position} />
          <JobNote id={a.id} note={a.staffNote ?? ''} />
        </div>
      </div>
    </>
  );
}

import Link from 'next/link';
import { STAFF_SECTIONS } from '@betpro/shared';
import { apiRequest, type Me } from '@/lib/api';
import { Card, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { NewStaff, StaffEditor } from './staff-forms';
import type { StaffRow } from './types';

export const metadata = { title: 'Staff & roles' };

const ROLE: Record<StaffRow['role'], string> = { owner: 'Owner (superadmin)', admin: 'Full admin', viewer: 'View everything', staff: 'Staff (chosen sections)' };

export default async function StaffPage() {
  const me = await apiRequest<Me>('/me');
  if (me.role !== 'owner') return <Card className="p-6 text-sm">Only the owner can manage staff.</Card>;
  const { data } = await apiRequest<{ data: StaffRow[] }>('/staff');
  return (
    <>
      <PageHeader title="Staff & roles" subtitle="Every admin login and what it can use. Staff only see the sections you tick; View = look only, Manage = look and change. Changes apply at once." />
      <div className="space-y-3">
        {data.map((s) => {
          const sections = STAFF_SECTIONS.filter((x) => s.permissions?.[x.key]);
          return (
            <Card key={s.id} className="p-4">
              <div data-testid="staff-row" className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold">
                    {s.fullName ?? s.email} {!s.active && <span className="ml-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-red-700">Blocked</span>}
                    {s.id === me.id && <span className="ml-1 rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-muted">You</span>}
                  </p>
                  <p className="text-sm text-muted">
                    {s.email} · {ROLE[s.role]} · last sign-in {s.lastLoginAt ? <LocalTime iso={s.lastLoginAt} /> : 'never'}
                    {s.applicationId && <> · <Link href={`/careers/${s.applicationId}`} className="text-brand-600 underline">job application</Link></>}
                  </p>
                  {s.role === 'staff' && (
                    <p className="mt-1 flex flex-wrap gap-1 text-xs">
                      {sections.length === 0 ? <span className="text-muted">No sections yet</span> : sections.map((x) => (
                        <span key={x.key} className={`rounded-full px-2 py-0.5 font-semibold ${s.permissions?.[x.key] === 'manage' ? 'bg-green-50 text-green-800' : 'bg-brand-50 text-brand-700'}`}>
                          {x.dashboardPart ? `Dashboard: ${x.label}` : `${x.label}: ${s.permissions?.[x.key] === 'manage' ? 'manage' : 'view'}`}
                        </span>
                      ))}
                    </p>
                  )}
                </div>
              </div>
              {s.role !== 'owner' && s.id !== me.id && <StaffEditor staff={s} />}
            </Card>
          );
        })}
      </div>
      <NewStaff />
    </>
  );
}

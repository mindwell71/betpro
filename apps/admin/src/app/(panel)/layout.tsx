import Link from 'next/link';
import { LogOut } from 'lucide-react';
import { apiRequest, type Me } from '@/lib/api';
import { logoutAction } from '../actions';
import { MobileNav, Sidebar } from '@/components/nav';
import { Logo } from '@/components/logo';
import { PageLoader } from '@/components/page-loader';
import { Suspense } from 'react';
import { headers } from 'next/headers';
import { STAFF_SECTIONS, sectionForPage, staffAllowed } from '@betpro/shared';
import { redirect } from 'next/navigation';

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const me = await apiRequest<Me>('/me');
  const owner = me.role === 'owner';
  // Staff see only the sections the owner gave them; everyone else sees everything their role allows.
  const can = (section: string | null) => (me.role === 'staff' ? staffAllowed(me.permissions, section, 'view') : section !== 'owner' || owner);
  const path = (await headers()).get('x-admin-path') ?? '/';
  const allowedHere = me.role !== 'staff' || can(sectionForPage(path));
  // Staff without the dashboard start on the first section they were given.
  if (me.role === 'staff' && path === '/' && !allowedHere) {
    const first = STAFF_SECTIONS.find((x) => x.pages.length > 0 && staffAllowed(me.permissions, x.key, 'view'));
    redirect(first ? first.pages[0]! : '/account');
  }
  const skip = <T,>(section: string, fallback: T, load: () => Promise<T>) => (can(section) ? load().catch(() => fallback) : Promise.resolve(fallback));
  const [chat, fraud, staff, agentRequests, maintenance, manual, partnerRequests, partnerWithdrawals, jobs, withdrawals] = await Promise.all([
    skip('support', { support: 0, reports: 0 }, () => apiRequest<{ support: number; reports: number }>('/chat/unread')),
    skip('fraud', { open: 0 }, () => apiRequest<{ open: number }>('/fraud/alerts?status=open&pageSize=1')),
    skip('bets', { data: [] as unknown[] }, () => apiRequest<{ data: unknown[] }>('/tickets/staff-markets?limit=200')),
    skip('agents', { data: [] as unknown[] }, () => apiRequest<{ data: unknown[] }>('/agent-applications?status=pending')),
    skip('settings', { enabled: false }, () => apiRequest<{ enabled: boolean }>('/maintenance')),
    skip('payments', { pending: 0 }, () => apiRequest<{ pending: number }>('/manual-deposits?status=pending')),
    skip('owner', { counts: { new: 0 } }, () => apiRequest<{ counts: { new: number } }>('/partner-enquiries?status=new')),
    skip('owner', { pending: 0 }, () => apiRequest<{ pending: number }>('/partner-investments/pending-count')),
    skip('owner', { counts: { new: 0 } }, () => apiRequest<{ counts: { new: number } }>('/jobs?status=new')),
    skip('payments', { pending: { count: 0 } }, () => apiRequest<{ pending: { count: number } }>('/payments/withdrawals?status=pending&pageSize=1')),
  ]);
  const badges = { '/withdrawals': withdrawals.pending.count, '/support': chat.support, '/chat-moderation': chat.reports, '/fraud': fraud.open, '/settle-markets': staff.data.length, '/agents': agentRequests.data.length, '/ecocash-deposits': manual.pending, '/partner-requests': partnerRequests.counts.new, '/partner-investments': partnerWithdrawals.pending, '/careers': jobs.counts.new };
  const access = me.role === 'staff' ? (me.permissions ?? {}) : null;
  return (
    <div className="flex min-h-dvh">
      <Suspense fallback={null}>
        <PageLoader />
      </Suspense>
      <Sidebar badges={badges} owner={owner} access={access} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-white px-4 lg:px-6">
          <MobileNav badges={badges} owner={owner} access={access} />
          <span className="lg:hidden"><Logo /></span>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="hidden text-right sm:block">
              <span className="block font-semibold">{me.email}</span>
              <span className="block text-xs capitalize text-muted">{me.role}</span>
            </span>
            <form action={logoutAction}>
              <button className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 font-medium hover:bg-surface">
                <LogOut className="size-4" aria-hidden /> Sign out
              </button>
            </form>
          </div>
        </header>
        {maintenance.enabled && (
          <Link href="/settings#maintenance" role="alert" className="block bg-red-600 px-4 py-2 text-center text-sm font-bold text-white hover:bg-red-700">
            Maintenance mode is ON: players see the “back soon” page and cannot bet, deposit or withdraw. Turn it off in Betting settings.
          </Link>
        )}
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">
          {allowedHere ? (
            children
          ) : (
            <div role="alert" className="mx-auto mt-10 max-w-md rounded-xl border border-line bg-white p-6 text-center">
              <p className="text-lg font-bold">You do not have access to this section</p>
              <p className="mt-1 text-sm text-muted">Ask the owner to give your login access to it.</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

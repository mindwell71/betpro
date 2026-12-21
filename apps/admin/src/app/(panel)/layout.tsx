import Link from 'next/link';
import { LogOut } from 'lucide-react';
import { apiRequest, type Me } from '@/lib/api';
import { logoutAction } from '../actions';
import { MobileNav, Sidebar } from '@/components/nav';
import { Logo } from '@/components/logo';
import { PageLoader } from '@/components/page-loader';
import { Suspense } from 'react';

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const [me, chat, fraud, staff, agentRequests, maintenance, manual, partnerRequests, partnerWithdrawals] = await Promise.all([
    apiRequest<Me>('/me'),
    apiRequest<{ support: number; reports: number }>('/chat/unread').catch(() => ({ support: 0, reports: 0 })),
    apiRequest<{ open: number }>('/fraud/alerts?status=open&pageSize=1').catch(() => ({ open: 0 })),
    apiRequest<{ data: unknown[] }>('/tickets/staff-markets?limit=200').catch(() => ({ data: [] })),
    apiRequest<{ data: unknown[] }>('/agent-applications?status=pending').catch(() => ({ data: [] })),
    apiRequest<{ enabled: boolean }>('/maintenance').catch(() => ({ enabled: false })),
    apiRequest<{ pending: number }>('/manual-deposits?status=pending').catch(() => ({ pending: 0 })),
    apiRequest<{ counts: { new: number } }>('/partner-enquiries?status=new').catch(() => ({ counts: { new: 0 } })),
    apiRequest<{ pending: number }>('/partner-investments/pending-count').catch(() => ({ pending: 0 })),
  ]);
  const badges = { '/support': chat.support, '/chat-moderation': chat.reports, '/fraud': fraud.open, '/settle-markets': staff.data.length, '/agents': agentRequests.data.length, '/ecocash-deposits': manual.pending, '/partner-requests': partnerRequests.counts.new, '/partner-investments': partnerWithdrawals.pending };
  return (
    <div className="flex min-h-dvh">
      <Suspense fallback={null}>
        <PageLoader />
      </Suspense>
      <Sidebar badges={badges} owner={me.role === 'owner'} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-white px-4 lg:px-6">
          <MobileNav badges={badges} owner={me.role === 'owner'} />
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
          {children}
        </main>
      </div>
    </div>
  );
}

import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Header } from '@/components/header';
import { StaffViewBanner } from '@/components/staff-view-banner';
import { Splash } from '@/components/splash';
import { PageLoader } from '@/components/page-loader';
import { Suspense } from 'react';
import { BottomNav } from '@/components/bottom-nav';
import { DesktopSidebar } from '@/components/desktop-sidebar';
import { Footer } from '@/components/footer';
import { BetSlipProvider, type FreeBet } from '@/components/bet-slip/context';
import { BetSlipPanel, BetSlipSheet } from '@/components/bet-slip/bet-slip';
import { getSports } from '@/lib/api';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import type { BetLimits } from '@/components/bet-slip/context';
import { PwaProvider } from '@/components/app/pwa';
import { AppBanner } from '@/components/app/app-banner';
import { ChatProvider } from '@/components/chat/chat-provider';
import { ChatButton } from '@/components/chat/chat-icons';
import type { ChatSummary } from '@/components/chat/types';

// Every page shows live sports data from the API, so render on each request.
export const dynamic = 'force-dynamic';

const SITE_NAME = process.env.NEXT_PUBLIC_SITE_NAME ?? 'BetProStar';

export const metadata: Metadata = {
  title: { default: `${SITE_NAME} — Sports Betting`, template: `%s · ${SITE_NAME}` },
  description: 'Bet on football, basketball, tennis and more with live odds.',
  applicationName: SITE_NAME,
  appleWebApp: { capable: true, title: SITE_NAME, statusBarStyle: 'default' },
  icons: { apple: '/icons/apple-touch-icon.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#ffffff',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [sports, player, limits, pushConfig] = await Promise.all([
    getSports(),
    getPlayer(),
    apiCall<BetLimits>('/betting/limits'),
    apiCall<{ enabled: boolean; publicKey: string | null }>('/push/config'),
  ]);
  const token = player ? await getToken() : undefined;
  const wallet = token ? await apiCall<{ balanceCents: number; bonusBalanceCents?: number }>('/wallet', { token }) : null;
  const balanceCents = wallet?.ok ? wallet.data.balanceCents : null;
  const bonusBalanceCents = wallet?.ok ? (wallet.data.bonusBalanceCents ?? 0) : 0;
  const freeBets = token ? await apiCall<{ data: FreeBet[] }>('/free-bets', { token }) : null;
  const [unread, chat] = token
    ? await Promise.all([apiCall<{ unread: number }>('/notifications/unread', { token }), apiCall<ChatSummary>('/chat/summary', { token })])
    : [null, null];
  const sportList = sports.ok ? sports.data : [];

  return (
    // The splash script adds classes to <html> before React loads.
    <html lang="en" suppressHydrationWarning>
      <body>
        {player?.staffView && <StaffViewBanner name={player.fullName} phone={player.phone} />}
        <Splash />
        <Suspense fallback={null}>
          <PageLoader />
        </Suspense>
        <PwaProvider pushPublicKey={pushConfig.ok && pushConfig.data.enabled ? pushConfig.data.publicKey : null}>
        <ChatProvider signedIn={Boolean(player)} initialUnread={chat?.ok ? chat.data.unread : null}>
        <BetSlipProvider signedIn={Boolean(player)} balanceCents={balanceCents} bonusBalanceCents={bonusBalanceCents} limits={limits.ok ? limits.data : undefined} freeBets={freeBets?.ok ? freeBets.data.data : []}>
          <Header sports={sportList} phone={player?.phone ?? null} isAgent={player?.isAgent ?? false} balanceCents={balanceCents ?? 0} unread={unread?.ok ? unread.data.unread : 0} />
          <div className="mx-auto w-full max-w-7xl lg:grid lg:grid-cols-[220px_minmax(0,1fr)_320px] lg:gap-6 lg:px-6 lg:py-6">
            <DesktopSidebar sports={sportList} />
            <main className="min-h-[60vh] pb-48 lg:pb-0">
              {player && <AppBanner />}
              {children}
              <Footer />
            </main>
            <BetSlipPanel />
          </div>
          <BottomNav sports={sportList} signedIn={Boolean(player)} isAgent={player?.isAgent ?? false} />
          <BetSlipSheet />
          {player && <ChatButton />}
        </BetSlipProvider>
        </ChatProvider>
        </PwaProvider>
      </body>
    </html>
  );
}

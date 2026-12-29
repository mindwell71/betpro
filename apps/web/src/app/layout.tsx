import type { Metadata, Viewport } from 'next';
import { jsonLd, SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, SITE_URL, siteJsonLd } from '@/lib/site';
import './globals.css';
import { Header } from '@/components/header';
import { StaffViewBanner } from '@/components/staff-view-banner';
import { Splash } from '@/components/splash';
import { PageLoader } from '@/components/page-loader';
import { WhatsappButton } from '@/components/whatsapp-button';
import { TelegramButton } from '@/components/telegram-button';
import { MaintenancePage } from '@/components/maintenance-page';
import { GeoBlockedPage } from '@/components/geo-blocked-page';
import { Preloader } from '@/components/preloader';
import { Suspense } from 'react';
import { cookies } from 'next/headers';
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

export const metadata: Metadata = {
  // All relative links (canonical, sharing images) are made absolute with the public site address.
  metadataBase: new URL(SITE_URL),
  title: { default: `${SITE_NAME} — ${SITE_TAGLINE}`, template: `%s · ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: ['sports betting', 'online betting', 'football betting', 'live betting', 'betting odds', 'EcoCash betting', 'Zimbabwe betting', 'bet online', SITE_NAME],
  openGraph: { type: 'website', siteName: SITE_NAME, title: `${SITE_NAME} — ${SITE_TAGLINE}`, description: SITE_DESCRIPTION, locale: 'en' },
  twitter: { card: 'summary_large_image', title: `${SITE_NAME} — ${SITE_TAGLINE}`, description: SITE_DESCRIPTION },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 } },
  formatDetection: { telephone: false },
  category: 'sports',
  appleWebApp: { capable: true, title: SITE_NAME, statusBarStyle: 'default' },
  icons: { apple: '/icons/apple-touch-icon.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Light is the default theme; the switch updates this for dark mode.
  themeColor: '#ffffff',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [sports, player, limits, pushConfig, site] = await Promise.all([
    getSports(),
    getPlayer(),
    apiCall<BetLimits>('/betting/limits'),
    apiCall<{ enabled: boolean; publicKey: string | null }>('/push/config'),
    apiCall<{ whatsappGroupUrl: string | null; telegramGroupUrl?: string | null; maintenance: { message: string; endsAt: string | null } | null; geoBlocked?: { country: string | null } | null }>('/site'),
  ]);
  // Outside the countries BetProStar works in: only the "not available" page.
  if (site.ok && site.data.geoBlocked) {
    const dark = (await cookies()).get('theme')?.value === 'dark';
    return (
      <html lang="en" className={dark ? 'dark' : undefined}>
        <body>
          <GeoBlockedPage country={site.data.geoBlocked.country} />
        </body>
      </html>
    );
  }
  // Maintenance mode: players only see the "back soon" page.
  if (site.ok && site.data.maintenance) {
    const dark = (await cookies()).get('theme')?.value === 'dark';
    return (
      <html lang="en" className={dark ? 'dark' : undefined}>
        <body>
          <MaintenancePage message={site.data.maintenance.message} endsAt={site.data.maintenance.endsAt} whatsappUrl={site.data.whatsappGroupUrl} telegramUrl={site.data.telegramGroupUrl ?? null} />
        </body>
      </html>
    );
  }
  const token = player ? await getToken() : undefined;
  const wallet = token ? await apiCall<{ balanceCents: number; bonusBalanceCents?: number }>('/wallet', { token }) : null;
  const balanceCents = wallet?.ok ? wallet.data.balanceCents : null;
  const bonusBalanceCents = wallet?.ok ? (wallet.data.bonusBalanceCents ?? 0) : 0;
  const freeBets = token ? await apiCall<{ data: FreeBet[] }>('/free-bets', { token }) : null;
  const [unread, chat] = token
    ? await Promise.all([apiCall<{ unread: number }>('/notifications/unread', { token }), apiCall<ChatSummary>('/chat/summary', { token })])
    : [null, null];
  const sportList = sports.ok ? sports.data : [];
  // Light mode unless the player chose dark.
  const dark = (await cookies()).get('theme')?.value === 'dark';

  return (
    // The splash script adds classes to <html> before React loads.
    <html lang="en" className={dark ? 'dark' : undefined} suppressHydrationWarning>
      <body>
        {player?.staffView && <StaffViewBanner name={player.fullName} phone={player.phone} />}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(siteJsonLd()) }} />
        <Splash />
        <Suspense fallback={null}>
          <PageLoader />
        </Suspense>
        <PwaProvider pushPublicKey={pushConfig.ok && pushConfig.data.enabled ? pushConfig.data.publicKey : null}>
        <ChatProvider signedIn={Boolean(player)} initialUnread={chat?.ok ? chat.data.unread : null}>
        <BetSlipProvider signedIn={Boolean(player)} balanceCents={balanceCents} bonusBalanceCents={bonusBalanceCents} limits={limits.ok ? limits.data : undefined} freeBets={freeBets?.ok ? freeBets.data.data : []}>
          <DesktopSidebar sports={sportList} signedIn={Boolean(player)} isAgent={player?.isAgent ?? false} isPartner={player?.isPartner ?? false} isWorker={player?.isWorker ?? false} />
          <Header sports={sportList} phone={player?.phone ?? null} isAgent={player?.isAgent ?? false} isPartner={player?.isPartner ?? false} isWorker={player?.isWorker ?? false} balanceCents={balanceCents ?? 0} unread={unread?.ok ? unread.data.unread : 0} />
          {/* Desktop uses the whole screen: the menu is fixed on the left, matches fill the middle, bet slip on the right. */}
          {/* With nothing picked the bet slip is hidden and the matches take its space too. */}
          <div className="w-full lg:grid lg:grid-cols-[minmax(0,1fr)] lg:gap-5 lg:py-5 lg:pl-[284px] lg:pr-5 lg:has-[[data-slip-empty=false]]:grid-cols-[minmax(0,1fr)_330px] xl:has-[[data-slip-empty=false]]:grid-cols-[minmax(0,1fr)_360px] 2xl:gap-6 2xl:pl-[312px] 2xl:pr-8 2xl:has-[[data-slip-empty=false]]:grid-cols-[minmax(0,1fr)_390px]">
            <main className="min-h-[60vh] pb-32 lg:pb-0">
              {player && <AppBanner />}
              {children}
              <Footer />
            </main>
            <BetSlipPanel />
          </div>
          <BottomNav sports={sportList} />
          <BetSlipSheet />
          <Preloader signedIn={Boolean(player)} />
          {player && <ChatButton />}
          {site.ok && site.data.whatsappGroupUrl && <WhatsappButton url={site.data.whatsappGroupUrl} />}
          {site.ok && site.data.telegramGroupUrl && <TelegramButton url={site.data.telegramGroupUrl} aboveWhatsapp={Boolean(site.data.whatsappGroupUrl)} />}
        </BetSlipProvider>
        </ChatProvider>
        </PwaProvider>
      </body>
    </html>
  );
}

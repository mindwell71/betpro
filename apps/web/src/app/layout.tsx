import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Header } from '@/components/header';
import { BottomNav } from '@/components/bottom-nav';
import { DesktopSidebar } from '@/components/desktop-sidebar';
import { Footer } from '@/components/footer';
import { BetSlipProvider } from '@/components/bet-slip/context';
import { BetSlipPanel, BetSlipSheet } from '@/components/bet-slip/bet-slip';
import { getSports } from '@/lib/api';
import { getPlayer } from '@/lib/auth';

// Every page shows live sports data from the API, so render on each request.
export const dynamic = 'force-dynamic';

const SITE_NAME = process.env.NEXT_PUBLIC_SITE_NAME ?? 'BetPro';

export const metadata: Metadata = {
  title: { default: `${SITE_NAME} — Sports Betting`, template: `%s · ${SITE_NAME}` },
  description: 'Bet on football, basketball, tennis and more with live odds.',
  applicationName: SITE_NAME,
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#ffffff',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [sports, player] = await Promise.all([getSports(), getPlayer()]);
  const sportList = sports.ok ? sports.data : [];

  return (
    <html lang="en">
      <body>
        <BetSlipProvider signedIn={Boolean(player)}>
          <Header sports={sportList} phone={player?.phone ?? null} isAgent={player?.isAgent ?? false} />
          <div className="mx-auto w-full max-w-7xl lg:grid lg:grid-cols-[220px_minmax(0,1fr)_320px] lg:gap-6 lg:px-6 lg:py-6">
            <DesktopSidebar sports={sportList} />
            <main className="min-h-[60vh] pb-48 lg:pb-0">
              {children}
              <Footer />
            </main>
            <BetSlipPanel />
          </div>
          <BottomNav />
          <BetSlipSheet />
        </BetSlipProvider>
      </body>
    </html>
  );
}

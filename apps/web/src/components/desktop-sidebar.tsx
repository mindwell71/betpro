import Link from 'next/link';
import { Briefcase, Crown, Gift, Handshake, Headphones, LayoutDashboard, MonitorPlay, Receipt, ScrollText, Spade, Ticket, Zap } from 'lucide-react';
import type { Sport } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';
import { Logo } from './logo';
import { AviatorIcon, NavigatorIcon } from './aviator-icon';
import { ThemeSwitch } from './theme-toggle';

const row = 'flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium text-ink/85 transition hover:bg-surface hover:text-ink';
const heading = 'px-3 pb-1.5 pt-5 text-xs font-bold uppercase tracking-[0.12em] text-muted';

/**
 * Desktop menu: a full-height column on the left with the logo on top, then sports, games and
 * the rest of the site. Phones use the bottom bar and the slide-in menu instead.
 */
export function DesktopSidebar({ sports, signedIn, isAgent, isPartner = false, isWorker = false }: { sports: Sport[]; signedIn: boolean; isAgent: boolean; isPartner?: boolean; isWorker?: boolean }) {
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-[260px] flex-col border-r border-line bg-white lg:flex 2xl:w-[280px]">
      <div className="flex h-16 shrink-0 items-center border-b border-line px-5">
        <Logo />
      </div>
      <div className="no-scrollbar flex-1 overflow-y-auto px-3 pb-4">
        <nav aria-label="Sports">
          <p className={heading}>Sports</p>
          <Link href="/live" className={row}>
            <span className="relative grid size-6 place-items-center" aria-hidden>
              <span className="absolute size-3 animate-ping rounded-full bg-red-500/50" />
              <span className="relative size-2.5 rounded-full bg-red-500" />
            </span>
            <span className="font-semibold">Live now</span>
          </Link>
          {sports.length === 0 && <p className="px-3 py-2 text-sm text-muted">Sports list unavailable</p>}
          {sports.filter((s) => s.slug === 'football').map((s) => (
            <Link key={s.slug} href={`/sports/${s.slug}`} className={row}>
              <span className="grid size-6 place-items-center text-lg" aria-hidden>
                {sportEmoji(s.icon)}
              </span>
              <span>{s.name}</span>
              {s.eventCount > 0 && <span className="ml-auto rounded-full bg-surface px-2 py-0.5 text-xs font-semibold tabular-nums text-muted">{s.eventCount}</span>}
            </Link>
          ))}
        </nav>
        <nav aria-label="Games">
          <p className={heading}>Games</p>
          <Link href="/aviator" className={row}>
            <AviatorIcon className="grid size-6 place-items-center rounded-full" planeClassName="size-3.5" />
            <span className="font-semibold">Aviator</span>
          </Link>
          <Link href="/casino" className={row}>
            <Spade className="size-5 text-brand-600" aria-hidden /> Casino
          </Link>
          <Link href="/virtual" className={row}>
            <MonitorPlay className="size-5 text-brand-600" aria-hidden /> Virtual
          </Link>
          <Link href="/zoom-football" className={row}>
            <Zap className="size-5 text-brand-600" aria-hidden /> Zoom Football
          </Link>
          <Link href="/navigator" className={row}>
            <NavigatorIcon className="grid size-6 place-items-center rounded-full" iconClassName="size-3.5" /> Navigator
          </Link>
        </nav>
        <nav aria-label="More">
          <p className={heading}>More</p>
          <Link href="/promotions" className={row}>
            <Gift className="size-5 text-brand-600" aria-hidden /> Promotions
          </Link>
          <Link href="/my-bets" className={row}>
            <Ticket className="size-5 text-brand-600" aria-hidden /> My bets
          </Link>
          {signedIn && (
            <Link href="/bonuses" className={row}>
              <Receipt className="size-5 text-brand-600" aria-hidden /> My bonuses
            </Link>
          )}
          {signedIn && (
            <Link href="/rewards" className={row}>
              <Crown className="size-5 text-brand-600" aria-hidden /> VIP &amp; daily rewards
            </Link>
          )}
          {isAgent && (
            <Link href="/agent" className={row}>
              <LayoutDashboard className="size-5 text-brand-600" aria-hidden /> Agent dashboard
            </Link>
          )}
          {isWorker && (
            <Link href="/worker" className={row}>
              <Briefcase className="size-5 text-brand-600" aria-hidden /> Worker dashboard
            </Link>
          )}
          {isPartner && (
            <Link href="/partner" className={row}>
              <Handshake className="size-5 text-brand-600" aria-hidden /> Partner dashboard
            </Link>
          )}
          <Link href="/chat/support" className={row}>
            <Headphones className="size-5 text-brand-600" aria-hidden /> Support
          </Link>
          <Link href="/rules" className={row}>
            <ScrollText className="size-5 text-brand-600" aria-hidden /> Betting rules
          </Link>
        </nav>
      </div>
      <div className="shrink-0 border-t border-line p-3">
        <ThemeSwitch />
      </div>
    </aside>
  );
}

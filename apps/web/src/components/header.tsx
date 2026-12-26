import Link from 'next/link';
import { Mail, Plus, Search, UserRound } from 'lucide-react';
import { formatUsd, type Sport } from '@betpro/shared';
import { Logo } from './logo';
import { SupportHeaderIcon } from './chat/chat-icons';
import { ThemeToggle } from './theme-toggle';
import { SideMenu } from './side-menu';

export function Header({ sports, phone, isAgent = false, isPartner = false, isWorker = false, balanceCents = 0, unread = 0 }: { sports: Sport[]; phone: string | null; isAgent?: boolean; isPartner?: boolean; isWorker?: boolean; balanceCents?: number; unread?: number }) {
  const balance = formatUsd(balanceCents);
  return (
    <header data-hide-in-game className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur lg:pl-[260px] 2xl:pl-[280px]">
      <div className="flex h-14 w-full items-center gap-1.5 px-2 min-[380px]:gap-2 min-[380px]:px-3 sm:gap-3 sm:px-4 lg:h-16 lg:px-5 2xl:px-8">
        {/* Phones: menu button in the top-left corner, then the logo. On desktop the logo sits at the top of the left menu. */}
        <SideMenu sports={sports} signedIn={Boolean(phone)} isAgent={isAgent} isPartner={isPartner} isWorker={isWorker} balanceCents={balanceCents} />
        {/* On very narrow phones the logo gives way (clipped at worst) so the account buttons always stay on screen. */}
        <span className="min-w-0 shrink overflow-hidden lg:hidden">
          <Logo />
        </span>
        <form action="/search" role="search" className="hidden w-full max-w-md items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5 transition focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20 lg:flex">
          <Search className="size-5 shrink-0 text-muted" aria-hidden />
          <input type="search" name="q" minLength={2} maxLength={60} required placeholder="Search teams, leagues or countries" aria-label="Search matches" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted" />
        </form>
        {phone ? (
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
            <Link
              href="/deposit"
              aria-label="Deposit"
              className="grid h-7 min-w-7 place-items-center rounded-lg border-2 border-navy-900 px-1 text-xs font-bold text-navy-900 hover:bg-navy-900 hover:text-white min-[380px]:px-1.5 sm:h-auto sm:px-2.5 sm:py-1 sm:text-sm"
            >
              {/* Very narrow phones show a compact "+" so every header button stays on screen. */}
              <Plus className="size-4 min-[380px]:hidden" aria-hidden />
              <span className="hidden min-[380px]:inline">Deposit</span>
            </Link>
            <Link
              href="/wallet"
              aria-label={`Balance ${balance}`}
              className="rounded-lg bg-go-600 px-1.5 py-1 text-xs font-bold tabular-nums text-white sm:px-2.5 sm:py-1.5 sm:text-sm shadow-sm shadow-go-600/30 hover:bg-go-700"
            >
              {balance}
            </Link>
            <ThemeToggle className="hidden lg:grid" />
            <SupportHeaderIcon />
            <Link href="/notifications" aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'} className="relative grid size-8 place-items-center rounded-lg text-navy-900 hover:bg-surface sm:size-9">
              <Mail className="size-5 sm:size-6" aria-hidden />
              {unread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white" aria-hidden>
                  {unread > 9 ? '9+' : unread}
                </span>
              )}
            </Link>
            <Link href="/account" aria-label="My account" className="grid size-8 place-items-center rounded-full bg-navy-900 text-white ring-2 ring-brand-100 hover:bg-brand-700 sm:size-9">
              <UserRound className="size-4.5 sm:size-5" aria-hidden />
            </Link>
          </div>
        ) : (
        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          <ThemeToggle className="hidden lg:grid" />
          {/* Pill buttons: Rewards, Join (highlighted) and Log In. */}
          <Link href="/promotions" className="hidden rounded-full border-2 border-brand-600 px-3 py-1 text-sm font-bold text-brand-700 hover:bg-brand-50 min-[400px]:block dark:text-white">
            Rewards
          </Link>
          <Link href="/register" className="rounded-full border-2 border-go-600 bg-go-600 px-3 py-1 text-sm font-bold text-white shadow-sm shadow-go-600/30 hover:bg-go-700">
            Join
          </Link>
          <Link href="/login" className="rounded-full border-2 border-brand-600 px-3 py-1 text-sm font-bold text-brand-700 hover:bg-brand-50 dark:text-white">
            Log In
          </Link>
        </div>
        )}
      </div>
    </header>
  );
}

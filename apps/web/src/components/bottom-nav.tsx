'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronUp, CircleCheck, House, Radio, Trophy } from 'lucide-react';
import { accumulatorOdds, formatOdds } from '@betpro/shared/odds';
import { useBetSlip } from './bet-slip/context';
import { useNavTarget } from '@/lib/nav-target';
import type { Sport } from '@betpro/shared';
import { SportsSheet } from './sports-sheet';

/** Casino: a slot-machine window with three reels. */
function SlotsIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" aria-hidden>
      <rect x="2.5" y="5" width="19" height="14" rx="1.5" />
      <path d="M8.8 5v14M15.2 5v14M2.5 3h19" />
      <path d="M4.4 10h2.6l-1.6 4M10.7 10h2.6l-1.6 4M17 10h2.6L18 14" strokeLinecap="round" />
    </svg>
  );
}

/** In-Play: a broadcast signal with a red "on air" dot. */
function InPlayIcon({ className = '' }: { className?: string }) {
  return (
    <span className="relative grid place-items-center">
      <Radio className={className} />
      <span className="absolute -right-0.5 -top-0.5 size-2 animate-pulse rounded-full bg-red-500 ring-2 ring-white dark:ring-[#0f1729]" aria-hidden />
    </span>
  );
}

const ITEMS = [
  { href: '/', label: 'Home', Icon: House, match: (p: string) => p === '/' },
  { href: '/sports', label: 'All Sports', Icon: Trophy, match: (p: string) => p.startsWith('/sports') },
  { href: '/live', label: 'In-Play', Icon: InPlayIcon, match: (p: string) => p === '/live' },
  { href: '/my-bets', label: 'My Bets', Icon: CircleCheck, match: (p: string) => p.startsWith('/my-bets') },
  { href: '/casino', label: 'Casino', Icon: SlotsIcon, match: (p: string) => p.startsWith('/casino') },
] as const;

/**
 * Phone bottom bar: five icons with labels (Home, All Sports, In-Play, My Bets, Casino), the open page
 * in green. With picks on the slip, a blue bar above it shows their count and total odds and opens the slip.
 */
export function BottomNav({ sports = [] }: { sports?: Sport[] }) {
  const router = useRouter();
  // The tapped button lights up at once, before its page has loaded.
  const target = useNavTarget();
  const current = usePathname();
  const pathname = target?.pathname ?? current;
  const { selections, combos, count: n, setOpen } = useBetSlip();

  return (
    <div data-hide-in-game className="fixed inset-x-0 bottom-0 z-40 lg:hidden">
      {n > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Open bet slip, ${n} selections`}
          className="flex w-full items-center justify-center gap-2 bg-brand-600 py-2 text-[13px] font-bold text-white shadow-[0_-4px_12px_rgba(0,0,0,0.15)]"
        >
          {n} selection{n > 1 ? 's' : ''} · Total odds {formatOdds(accumulatorOdds([...selections.map((s) => s.odds), ...combos.map((c) => c.odds)]))}
          <ChevronUp className="size-4" aria-hidden />
        </button>
      )}
      <nav className="pb-safe border-t border-line bg-white dark:bg-[#0f1729]" aria-label="Primary">
        <ul className="mx-auto grid h-[62px] max-w-lg grid-cols-5">
          {ITEMS.map(({ href, label, Icon, match }) => {
            const active = match(pathname);
            const cls = `flex h-full w-full flex-col items-center justify-center gap-1 whitespace-nowrap text-[11.5px] font-bold ${active ? 'text-go-600 dark:text-[#4ade80]' : 'text-gray-700 dark:text-white/85'}`;
            // All Sports opens the Sports sheet; a sport opens its page.
            if (href === '/sports' && sports.length > 0)
              return (
                <li key={href}>
                  <SportsSheet
                    sports={sports}
                    sport={pathname.startsWith('/sports/') ? pathname.split('/')[2] : undefined}
                    onPick={(slug) => router.push(slug ? `/sports/${slug}` : '/?tab=upcoming')}
                    trigger={(open) => (
                      <button type="button" onClick={open} aria-haspopup="dialog" aria-current={active ? 'page' : undefined} className={cls}>
                        <Icon className="size-6" />
                        {label}
                      </button>
                    )}
                  />
                </li>
              );
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex h-full flex-col items-center justify-center gap-1 whitespace-nowrap text-[11.5px] font-bold ${active ? 'text-go-600 dark:text-[#4ade80]' : 'text-gray-700 dark:text-white/85'}`}
                >
                  <Icon className="size-6" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

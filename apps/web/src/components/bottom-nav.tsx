'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronUp, Dice5, UserRound } from 'lucide-react';
import { accumulatorOdds, formatOdds, type Sport } from '@betpro/shared';
import { SideMenu } from './side-menu';
import { useBetSlip } from './bet-slip/context';

/** Simple football icon (lucide has none) drawn in the same line style as the other icons. */
function FootballIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" className={className} aria-hidden>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 7.6l3.6 2.6-1.4 4.2H9.8l-1.4-4.2z" fill="currentColor" />
      <path d="M12 7.6V2.6M15.6 10.2l4.6-1.6M14.2 14.4l2.9 4.1M9.8 14.4l-2.9 4.1M8.4 10.2L3.8 8.6" />
    </svg>
  );
}

/** Poker-chip style bet slip button face. */
function ChipIcon() {
  const segments = Array.from({ length: 8 }, (_, i) => i * 45);
  return (
    <svg viewBox="0 0 60 60" className="size-full" aria-hidden>
      <circle cx="30" cy="30" r="30" fill="#0b1437" />
      <circle cx="30" cy="30" r="25.5" fill="#fff" />
      {segments.map((deg) => (
        <rect key={deg} x="27" y="4.5" width="6" height="8" rx="1" fill="#0b1437" transform={`rotate(${deg} 30 30)`} />
      ))}
      <circle cx="30" cy="30" r="15.5" fill="#0b1437" />
      <circle cx="30" cy="30" r="12.5" fill="none" stroke="#fff" strokeWidth="2" />
      <text x="30" y="36.5" textAnchor="middle" fontSize="18" fontWeight="800" fill="#fff" fontFamily="system-ui, sans-serif">
        $
      </text>
    </svg>
  );
}

const ITEMS = [
  'menu',
  { href: '/sports', label: 'Sports', icon: FootballIcon, match: (p: string) => p.startsWith('/sports') || p === '/live' },
  null,
  { href: '/casino', label: 'Casino', icon: Dice5, match: (p: string) => p.startsWith('/casino') },
  { href: '/my-bets', label: 'My Bets', icon: UserRound, match: (p: string) => p.startsWith('/my-bets') },
] as const;

/**
 * Mobile footer: a green message strip that flows down into a bell-shaped curve around the
 * chip button, over a blue navigation bar.
 */
export function BottomNav({ sports, signedIn, isAgent }: { sports: Sport[]; signedIn: boolean; isAgent: boolean }) {
  const pathname = usePathname();
  const { selections, combos, count, setOpen } = useBetSlip();
  const n = count;

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 bg-green-500 lg:hidden">
      {n === 0 ? (
        <p className="py-2 text-center text-[15px] font-medium text-navy-900">Tap any odds to build your bet slip</p>
      ) : (
        <button
          onClick={() => setOpen(true)}
          className="flex w-full items-center justify-center gap-1.5 py-2 text-[15px] font-semibold text-navy-900"
        >
          {n} selection{n > 1 ? 's' : ''} · Total odds {formatOdds(accumulatorOdds([...selections.map((s) => s.odds), ...combos.map((c) => c.odds)]))}
          <ChevronUp className="size-4" aria-hidden />
        </button>
      )}

      <nav className="pb-safe relative" aria-label="Primary">
        <NavBackground />
        <ul className="relative mx-auto grid h-[88px] max-w-lg grid-cols-5 grid-rows-[88px] items-end">
          {ITEMS.map((item) => {
            if (item === 'menu') {
              return (
                <li key="menu">
                  <SideMenu sports={sports} signedIn={signedIn} isAgent={isAgent} />
                </li>
              );
            }
            if (!item) {
              return (
                <li key="slip" className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setOpen(true)}
                    className="relative flex flex-col items-center gap-1.5 pb-2"
                    aria-label={`Open bet slip, ${n} selections`}
                  >
                    <span className="block size-14 rounded-full shadow-md shadow-black/30">
                      <ChipIcon />
                    </span>
                    {n > 0 && (
                      <span className="absolute -right-1 -top-1 grid min-w-6 place-items-center rounded-full bg-red-500 px-1.5 text-xs font-bold text-white ring-2 ring-white">
                        {n}
                      </span>
                    )}
                    <span className="text-[13px] font-medium text-white/70">Bet Slip</span>
                  </button>
                </li>
              );
            }
            const active = item.match(pathname);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={`flex flex-col items-center gap-1.5 pb-2 text-[13px] ${active ? 'font-semibold text-green-400' : 'font-medium text-white/70'}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon className="size-7" />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

/**
 * Blue bar whose top edge dips in a smooth bell around the chip button, letting the green
 * strip above flow down around it. The middle is a fixed-width SVG so the curve never stretches.
 */
function NavBackground() {
  return (
    <div className="pointer-events-none absolute inset-0 flex" aria-hidden>
      <div className="flex-1 bg-brand-700" />
      <div className="-mx-px flex w-[160px] shrink-0 flex-col">
        <svg width="160" height="88" viewBox="0 0 160 88" className="block shrink-0 fill-brand-700">
          {/* Notch: circle centred at (80, 28), r = 33, joined to the edges by S-curves. */}
          <path d="M0 0 C25 0 39.4 23.7 51.4 44.5 A33 33 0 0 0 108.6 44.5 C120.6 23.7 135 0 160 0 V88 H0 Z" />
        </svg>
        <div className="-mt-px flex-1 bg-brand-700" />
      </div>
      <div className="flex-1 bg-brand-700" />
    </div>
  );
}

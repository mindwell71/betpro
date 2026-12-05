'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarClock, ChevronUp, Tv, UserRound } from 'lucide-react';
import type { Sport } from '@betpro/shared';
import { accumulatorOdds, formatOdds } from '@betpro/shared/odds';
import { SideMenu } from './side-menu';
import { useBetSlip } from './bet-slip/context';
import { useNavTarget } from '@/lib/nav-target';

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

/** Live: a TV screen with a red "on air" dot that pulses. */
function LiveIcon({ active }: { active: boolean }) {
  return (
    <span className="relative grid size-6 place-items-center">
      <Tv className={`size-[22px] ${active ? 'text-green-400' : 'text-white/80'}`} strokeWidth={2} />
      <span className="absolute -right-0.5 -top-0.5 flex size-2" aria-hidden>
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-75" />
        <span className="relative inline-flex size-2 rounded-full bg-red-500 ring-2 ring-[#0f1729]" />
      </span>
    </span>
  );
}

const ITEMS = [
  'menu',
  { href: '/live', label: 'Live', icon: LiveIcon, match: (p: string) => p === '/live' },
  null,
  { href: '/upcoming', label: 'Upcoming', icon: (_: { active: boolean }) => <CalendarClock className="size-[22px]" />, match: (p: string) => p.startsWith('/upcoming') },
  { href: '/my-bets', label: 'My Bets', icon: (_: { active: boolean }) => <UserRound className="size-[22px]" />, match: (p: string) => p.startsWith('/my-bets') },
] as const;

/**
 * Mobile footer: a blue strip that flows down into a bell-shaped curve around the chip button, over
 * the dark navy navigation bar.
 */
export function BottomNav({ sports, signedIn, isAgent }: { sports: Sport[]; signedIn: boolean; isAgent: boolean }) {
  // The tapped button lights up at once, before its page has loaded.
  const target = useNavTarget();
  const current = usePathname();
  const pathname = target?.pathname ?? current;
  const { selections, combos, count, setOpen } = useBetSlip();
  const n = count;

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 bg-[#1550e0] lg:hidden">
      {/* With picks, their count and total odds show on the blue strip. */}
      {n === 0 ? (
        // Empty slip: just a slim blue band, no message.
        <div className="h-3" aria-hidden />
      ) : (
        <button onClick={() => setOpen(true)} className="flex w-full justify-center py-1">
          <span className="flex items-center gap-1.5 py-0.5 text-[13px] font-bold text-white">
            {n} selection{n > 1 ? 's' : ''} · Total odds {formatOdds(accumulatorOdds([...selections.map((s) => s.odds), ...combos.map((c) => c.odds)]))}
            <ChevronUp className="size-4" aria-hidden />
          </span>
        </button>
      )}

      <nav className="pb-safe relative" aria-label="Primary">
        <NavBackground />
        <ul className="relative mx-auto grid h-[56px] max-w-lg grid-cols-[1fr_1fr_64px_1fr_1fr] grid-rows-[56px] items-end">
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
                    className="relative flex flex-col items-center gap-0 pb-1"
                    aria-label={`Open bet slip, ${n} selections`}
                  >
                    <span className="block size-10 rounded-full shadow-md shadow-black/30">
                      <ChipIcon />
                    </span>
                    {n > 0 && (
                      <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-red-500 px-1.5 text-xs font-bold text-white ring-2 ring-white">
                        {n}
                      </span>
                    )}
                    <span className="whitespace-nowrap text-[10px] font-medium text-white/70">Bet Slip</span>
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
                  className={`flex flex-col items-center gap-0.5 whitespace-nowrap pb-1 text-[11px] ${active ? 'font-semibold text-green-400' : 'font-medium text-white/70'}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <span className="grid h-6 place-items-center">
                    <Icon active={active} />
                  </span>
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
 * Dark navy bar (the site’s own dark colour, in both themes) whose top edge dips in a smooth bell around the chip button, letting the green
 * strip above flow down around it. The middle is a fixed-width SVG so the curve never stretches.
 */
function NavBackground() {
  return (
    <div className="pointer-events-none absolute inset-0 flex" aria-hidden>
      <div className="flex-1 bg-[#0f1729]" />
      <div className="-mx-px flex w-[96px] shrink-0 flex-col">
        <svg width="96" height="56" viewBox="0 0 160 76" className="block shrink-0 fill-[#0f1729]">
          {/* Notch: circle centred at (80, 28), r = 33, joined to the edges by S-curves. */}
          <path d="M0 0 C25 0 39.4 19.7 51.4 40.5 A33 33 0 0 0 108.6 40.5 C120.6 19.7 135 0 160 0 V88 H0 Z" />
        </svg>
        <div className="-mt-px flex-1 bg-[#0f1729]" />
      </div>
      <div className="flex-1 bg-[#0f1729]" />
    </div>
  );
}

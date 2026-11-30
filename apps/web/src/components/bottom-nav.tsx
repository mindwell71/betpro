'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Ticket, Trophy, Dices, ReceiptText } from 'lucide-react';
import { useBetSlip } from './bet-slip/context';

const ITEMS = [
  { href: '/', label: 'Home', icon: Home, match: (p: string) => p === '/' },
  { href: '/sports', label: 'Sports', icon: Trophy, match: (p: string) => p.startsWith('/sports') || p === '/live' },
  null,
  { href: '/casino', label: 'Casino', icon: Dices, match: (p: string) => p.startsWith('/casino') },
  { href: '/my-bets', label: 'My bets', icon: Ticket, match: (p: string) => p.startsWith('/my-bets') },
] as const;

export function BottomNav() {
  const pathname = usePathname();
  const { selections, setOpen } = useBetSlip();

  return (
    <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 bg-white lg:hidden" aria-label="Primary">
      <NavBackground />
      <ul className="relative mx-auto grid h-18 max-w-lg grid-cols-5 items-end">
        {ITEMS.map((item) => {
          if (!item) {
            return (
              <li key="slip" className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setOpen(true)}
                  className="relative -mt-5 flex flex-col items-center gap-2.5 pb-2"
                  aria-label={`Open bet slip, ${selections.length} selections`}
                >
                  <span className="grid size-14 place-items-center rounded-full bg-navy-900 text-white shadow-md shadow-navy-900/25">
                    <ReceiptText className="size-7" />
                  </span>
                  {selections.length > 0 && (
                    <span className="absolute right-0 top-0 grid min-w-6 place-items-center rounded-full bg-go-600 px-1.5 text-xs font-bold text-white ring-2 ring-white">
                      {selections.length}
                    </span>
                  )}
                  <span className="text-xs font-semibold text-ink">Bet slip</span>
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
                className={`flex flex-col items-center gap-1 pb-2 pt-2 text-xs font-semibold ${active ? 'text-brand-600' : 'text-navy-800'}`}
                aria-current={active ? 'page' : undefined}
              >
                <span className={`grid h-8 w-14 place-items-center rounded-full ${active ? 'bg-white shadow-sm' : ''}`}>
                  <Icon className="size-6" />
                </span>
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Light-green bar with a U-shaped notch in the middle that cradles the bet-slip button.
 * The notch is a fixed-width SVG (so the curve never stretches); the sides are plain fills.
 */
function NavBackground() {
  return (
    <div className="pointer-events-none absolute inset-0 flex drop-shadow-[0_-1px_0_rgba(17,24,39,0.08)]" aria-hidden>
      <div className="flex-1 bg-green-200" />
      <div className="-mx-px flex w-[110px] shrink-0 flex-col">
        <svg width="110" height="72" viewBox="0 0 110 72" className="block shrink-0 fill-green-200">
          {/* Notch: circle centred at (55, 8), r = 34, with soft shoulders. */}
          <path d="M0 0 H13 Q19 0 21.2 4 A34 34 0 1 0 88.8 4 Q91 0 97 0 H110 V72 H0 Z" />
        </svg>
        {/* Fills the phone's safe-area inset below the bar. */}
        <div className="-mt-px flex-1 bg-green-200" />
      </div>
      <div className="flex-1 bg-green-200" />
    </div>
  );
}

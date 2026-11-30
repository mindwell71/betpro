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
    <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white lg:hidden" aria-label="Primary">
      <ul className="mx-auto grid h-18 max-w-lg grid-cols-5 items-end">
        {ITEMS.map((item) => {
          if (!item) {
            return (
              <li key="slip" className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setOpen(true)}
                  className="relative -mt-8 flex flex-col items-center gap-1 pb-2"
                  aria-label={`Open bet slip, ${selections.length} selections`}
                >
                  <span className="grid size-16 place-items-center rounded-full border-4 border-white bg-navy-900 text-white shadow-lg">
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
                className={`flex flex-col items-center gap-1 pb-2 pt-2 text-xs font-semibold ${active ? 'text-brand-600' : 'text-muted'}`}
                aria-current={active ? 'page' : undefined}
              >
                <span className={`grid h-8 w-14 place-items-center rounded-full ${active ? 'bg-brand-100' : ''}`}>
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

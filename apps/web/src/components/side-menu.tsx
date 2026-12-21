'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Menu, X } from 'lucide-react';
import type { Sport } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';
import { Logo } from './logo';
import { ThemeSwitch } from './theme-toggle';

const LINKS = [
  { href: '/', label: 'Home' },
  { href: '/live', label: 'Live betting' },
  { href: '/sports', label: 'All sports' },
  { href: '/aviator', label: 'Aviator' },
  { href: '/casino', label: 'Casino' },
  { href: '/my-bets', label: 'My bets' },
  { href: '/promotions', label: 'Promotions' },
  { href: '/bonuses', label: 'My bonuses' },
  { href: '/rewards', label: 'VIP & daily rewards' },
  { href: '/chat', label: 'Group chat' },
  { href: '/chat/support', label: 'Support' },
  { href: '/partners', label: 'Become a partner' },
  { href: '/rules', label: 'Betting rules' },
  { href: '/responsible-gambling', label: 'Responsible gambling' },
];

export function SideMenu({ sports, signedIn, isAgent = false, isPartner = false }: { sports: Sport[]; signedIn: boolean; isAgent?: boolean; isPartner?: boolean }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <>
      {/* Top-left corner of the header, before the logo (phones and tablets). */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="-ml-1 grid size-8 shrink-0 place-items-center rounded-lg text-ink hover:bg-surface sm:size-9 lg:hidden"
        aria-label="Open menu"
        aria-expanded={open}
      >
        <Menu className="size-6" aria-hidden />
      </button>
      {/* Opened over the whole page (outside the sticky header, which would otherwise clip it). */}
      {open && createPortal(
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-navy-900/50" aria-label="Close menu" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[82%] max-w-xs flex-col overflow-y-auto bg-white shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-line px-4">
              <Logo />
              <button onClick={() => setOpen(false)} className="grid size-10 place-items-center rounded-lg hover:bg-surface" aria-label="Close menu">
                <X className="size-6" />
              </button>
            </div>
            <nav className="p-3" aria-label="Menu">
              {[...LINKS, ...(isAgent ? [{ href: '/agent', label: 'Agent dashboard' }] : []), ...(isPartner ? [{ href: '/partner', label: 'Partner dashboard' }] : []), signedIn ? { href: '/account', label: 'My account' } : { href: '/login', label: 'Log in / Register' }].map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  className={`block rounded-xl px-3 py-3 font-semibold ${pathname === l.href ? 'bg-brand-50 text-brand-600' : 'hover:bg-surface'}`}
                >
                  {l.label}
                </Link>
              ))}
            </nav>
            <div className="border-t border-line p-3">
              <ThemeSwitch />
            </div>
            {sports.length > 0 && (
              <div className="border-t border-line p-3">
                <p className="px-3 pb-2 text-xs font-bold uppercase tracking-wide text-muted">Sports</p>
                {sports.map((s) => (
                  <Link key={s.slug} href={`/sports/${s.slug}`} className="flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-surface">
                    <span aria-hidden>{sportEmoji(s.icon)}</span>
                    <span className="font-medium">{s.name}</span>
                    {s.eventCount > 0 && <span className="ml-auto text-sm text-muted">{s.eventCount}</span>}
                  </Link>
                ))}
              </div>
            )}
            <p className="mt-auto border-t border-line p-4 text-xs text-muted">18+ only. Please gamble responsibly.</p>
          </aside>
        </div>
      , document.body)}
    </>
  );
}

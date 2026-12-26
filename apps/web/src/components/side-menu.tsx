'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  ChevronRight,
  Crown,
  Gift,
  Briefcase,
  Headphones,
  House,
  LayoutDashboard,
  Megaphone,
  MessagesSquare,
  Menu,
  Monitor,
  Radio,
  Search,
  ShieldCheck,
  Ticket,
  UserRound,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { formatUsd, type Sport } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';
import { menuGamesAction, type AviatorGame } from '@/app/casino/actions';
import { AviatorIcon, NavigatorIcon } from './aviator-icon';
import { Logo } from './logo';
import { ThemeSwitch } from './theme-toggle';

/** Section heading with the slanted green bar. */
export function MenuHeading({ children, action, as: H = 'h2' }: { children: ReactNode; action?: ReactNode; as?: 'h1' | 'h2' }) {
  return (
    <div className="flex items-center gap-2 px-1 pb-2.5 pt-1">
      <span className="text-[19px] font-black italic leading-none text-go-600" aria-hidden>@</span>
      <H className="text-[17px] font-black uppercase italic tracking-wide text-ink">{children}</H>
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
}

function Tile({ href, label, icon, active, badge }: { href: string; label: string; icon: ReactNode; active: boolean; badge?: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`relative flex flex-col items-center justify-center gap-1.5 rounded-xl border px-1 py-3 text-center text-[12.5px] font-bold leading-tight transition ${
        active ? 'border-go-600 bg-go-50 text-go-700' : 'border-line bg-surface text-ink hover:border-brand-500'
      }`}
    >
      {badge}
      <span className="grid size-7 place-items-center text-brand-600" aria-hidden>
        {icon}
      </span>
      {label}
    </Link>
  );
}

function Row({ href, label, icon, note, active }: { href: string; label: string; icon: ReactNode; note?: ReactNode; active?: boolean }) {
  return (
    <Link href={href} aria-current={active ? 'page' : undefined} className={`flex items-center gap-3.5 rounded-xl px-3 py-3 text-[15.5px] font-semibold ${active ? 'bg-brand-50 text-brand-700 dark:text-white' : 'text-ink hover:bg-surface'}`}>
      <span className="grid size-6 shrink-0 place-items-center text-muted" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {note}
      <ChevronRight className="size-4.5 shrink-0 text-muted" aria-hidden />
    </Link>
  );
}

/** Games in the menu's Games row: asked once per page load, when the menu first opens. */
let gamesPending: Promise<AviatorGame[]> | null = null;

function GamesRow() {
  const [games, setGames] = useState<AviatorGame[] | null>(null);
  useEffect(() => {
    let live = true;
    gamesPending ??= menuGamesAction().catch(() => []);
    void gamesPending.then((g) => live && setGames(g));
    return () => {
      live = false;
    };
  }, []);
  const tile = 'block aspect-square w-[92px] shrink-0 overflow-hidden rounded-xl';
  return (
    <div className="-mx-3 flex snap-x gap-2.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none]" aria-label="Games" role="list">
      {games && games.length > 0 ? (
        games.map((g) => (
          <Link key={g.id} href={`/casino/play/${encodeURIComponent(g.id)}`} role="listitem" className="w-[92px] shrink-0 snap-start text-center">
            <span className={`${tile} bg-navy-900`}>
              {g.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={g.image} alt="" loading="lazy" className="size-full object-cover" />
              ) : (
                <span className="grid size-full place-items-center text-2xl font-black text-white">{g.name.slice(0, 2)}</span>
              )}
            </span>
            <span className="mt-1.5 block truncate text-[13px] font-semibold text-ink">{g.name}</span>
          </Link>
        ))
      ) : (
        <>
          <Link href="/aviator" role="listitem" className="w-[92px] shrink-0 text-center">
            <AviatorIcon className={`${tile} grid place-items-center`} planeClassName="size-10" />
            <span className="mt-1.5 block text-[13px] font-semibold text-ink">Aviator</span>
          </Link>
          <Link href="/navigator" role="listitem" className="w-[92px] shrink-0 text-center">
            <NavigatorIcon className={`${tile} grid place-items-center`} iconClassName="size-10" />
            <span className="mt-1.5 block text-[13px] font-semibold text-ink">Navigator</span>
          </Link>
          <Link href="/casino" role="listitem" className="w-[92px] shrink-0 text-center">
            <span className={`${tile} grid place-items-center bg-gradient-to-br from-brand-600 to-go-600 text-3xl`} aria-hidden>🎰</span>
            <span className="mt-1.5 block text-[13px] font-semibold text-ink">Casino</span>
          </Link>
        </>
      )}
    </div>
  );
}

export function SideMenu({
  sports,
  signedIn,
  isAgent = false,
  isPartner = false,
  isWorker = false,
  balanceCents = 0,
}: {
  sports: Sport[];
  signedIn: boolean;
  isAgent?: boolean;
  isPartner?: boolean;
  isWorker?: boolean;
  balanceCents?: number;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const live = sports.reduce((n, s) => n + (s.liveCount ?? 0), 0);
  // The menu's Sports section shows football only.
  const menuSports = sports.filter((s) => s.slug === 'football');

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

  const is = (href: string) => pathname === href;
  const help: { href: string; label: string; icon: ReactNode }[] = [
    { href: '/chat/support', label: 'Support', icon: <Headphones className="size-5.5" /> },
    { href: '/chat', label: 'Group chat', icon: <MessagesSquare className="size-5.5" /> },
    { href: '/rules', label: 'Betting rules', icon: <BookOpen className="size-5.5" /> },
    { href: '/responsible-gambling', label: 'Responsible gambling', icon: <ShieldCheck className="size-5.5" /> },
    isAgent ? { href: '/agent', label: 'Agent dashboard', icon: <LayoutDashboard className="size-5.5" /> } : { href: '/agent/apply', label: 'Become an agent', icon: <Megaphone className="size-5.5" /> },
    ...(isPartner ? [{ href: '/partner', label: 'Partner dashboard', icon: <LayoutDashboard className="size-5.5" /> }] : []),
    isWorker ? { href: '/worker', label: 'Worker dashboard', icon: <Briefcase className="size-5.5" /> } : { href: '/careers', label: 'Apply for work at BetProStar', icon: <Briefcase className="size-5.5" /> },
  ];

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
          <button className="absolute inset-0 bg-navy-900/60 backdrop-blur-[2px]" aria-label="Close menu" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[86%] max-w-sm flex-col overflow-y-auto overscroll-contain bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex h-16 shrink-0 items-center justify-between border-b border-line bg-white px-4">
              <Logo />
              <button onClick={() => setOpen(false)} className="grid size-10 place-items-center rounded-lg text-ink hover:bg-surface" aria-label="Close menu">
                <X className="size-6" />
              </button>
            </div>

            <div className="space-y-5 p-3">
              {/* Join / log in, or the balance with Deposit and Withdraw. */}
              <section className="relative overflow-hidden rounded-2xl border border-brand-100 bg-gradient-to-br from-brand-50 to-go-50 p-4">
                <span className="absolute -right-6 -top-6 size-24 rotate-12 rounded-2xl bg-go-600/20" aria-hidden />
                {signedIn ? (
                  <>
                    <MenuHeading>Your balance</MenuHeading>
                    <p className="px-1 text-3xl font-black tabular-nums text-ink">{formatUsd(balanceCents)}</p>
                    <div className="mt-3 grid grid-cols-2 gap-2.5">
                      <Link href="/deposit" className="grid h-12 place-items-center rounded-xl bg-go-600 text-[16px] font-bold text-white shadow-sm shadow-go-600/30 hover:bg-go-700">
                        Deposit
                      </Link>
                      <Link href="/deposit?tab=withdraw" className="grid h-12 place-items-center rounded-xl border-2 border-brand-600 bg-white text-[16px] font-bold text-brand-700 hover:bg-brand-50 dark:bg-transparent dark:text-white">
                        Withdraw
                      </Link>
                    </div>
                  </>
                ) : (
                  <>
                    <MenuHeading>New here?</MenuHeading>
                    <div className="grid grid-cols-2 gap-2.5">
                      <Link href="/register" className="grid h-12 place-items-center rounded-xl bg-go-600 text-[17px] font-bold text-white shadow-sm shadow-go-600/30 hover:bg-go-700">
                        Join
                      </Link>
                      <Link href="/login" className="grid h-12 place-items-center rounded-xl border-2 border-brand-600 bg-white text-[17px] font-bold text-brand-700 hover:bg-brand-50 dark:bg-transparent dark:text-white">
                        Log in
                      </Link>
                    </div>
                  </>
                )}
              </section>

              {/* Quick tiles. */}
              <nav className="grid grid-cols-4 gap-2" aria-label="Quick links">
                <Tile href="/" label="Home" icon={<House className="size-6" />} active={is('/')} />
                <Tile
                  href="/live"
                  label="Live"
                  icon={<Radio className="size-6" />}
                  active={is('/live')}
                  badge={live > 0 ? <span className="absolute right-1.5 top-1.5 rounded-full bg-red-600 px-1.5 text-[10px] font-bold leading-4 text-white">{live}</span> : undefined}
                />
                <Tile href="/promotions" label="Promotions" icon={<Gift className="size-6" />} active={is('/promotions')} />
                <Tile href="/my-bets" label="My bets" icon={<Ticket className="size-6" />} active={is('/my-bets')} />
                <Tile href="/virtual" label="Virtual" icon={<Monitor className="size-6" />} active={is('/virtual')} />
                <Tile href="/zoom-football" label="Zoom" icon={<Zap className="size-6" />} active={is('/zoom-football')} />
                <Tile href="/rewards" label="Rewards" icon={<Crown className="size-6" />} active={is('/rewards')} />
                <Tile href="/search" label="Search" icon={<Search className="size-6" />} active={is('/search')} />
              </nav>

              <section>
                <MenuHeading action={<Link href="/casino" className="text-[15px] font-bold text-go-600 hover:underline">All games</Link>}>Games</MenuHeading>
                <GamesRow />
              </section>

              {menuSports.length > 0 && (
                <section>
                  <MenuHeading>Sports</MenuHeading>
                  <nav aria-label="Sports menu">
                    {menuSports.map((s) => (
                      <Row
                        key={s.slug}
                        href={`/sports/${s.slug}`}
                        label={s.name}
                        active={is(`/sports/${s.slug}`)}
                        icon={<span className="text-xl">{sportEmoji(s.icon)}</span>}
                        note={
                          <span className="flex shrink-0 items-center gap-2">
                            {(s.liveCount ?? 0) > 0 && <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-5 text-white">{s.liveCount} live</span>}
                            {s.eventCount > 0 && <span className="text-[15px] font-bold tabular-nums text-ink">{s.eventCount}</span>}
                          </span>
                        }
                      />
                    ))}
                  </nav>
                </section>
              )}

              <section>
                <MenuHeading>Help &amp; more</MenuHeading>
                <nav aria-label="Menu">
                  {help.map((l) => (
                    <Row key={l.label} href={l.href} label={l.label} icon={l.icon} active={is(l.href)} />
                  ))}
                  {signedIn ? (
                    <>
                      <Row href="/bonuses" label="My bonuses" icon={<Gift className="size-5.5" />} active={is('/bonuses')} />
                      <Row href="/wallet" label="Wallet" icon={<Wallet className="size-5.5" />} active={is('/wallet')} />
                      <Row href="/account" label="My account" icon={<UserRound className="size-5.5" />} active={is('/account')} />
                    </>
                  ) : (
                    <Row href="/login" label="Log in / Register" icon={<UserRound className="size-5.5" />} />
                  )}
                </nav>
              </section>

              <div className="border-t border-line pt-3">
                <ThemeSwitch />
              </div>
            </div>
            <p className="mt-auto border-t border-line p-4 text-xs text-muted">18+ only. Please gamble responsibly.</p>
          </aside>
        </div>
      , document.body)}
    </>
  );
}

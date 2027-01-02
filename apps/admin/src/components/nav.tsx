'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useNavTarget } from '@/lib/nav-target';
import { useEffect, useState } from 'react';
import { Crown, Smartphone, ShieldCheck, KeyRound, Headset, ShieldAlert, Bell, Settings, LineChart, Landmark, Gift, Zap, MonitorPlay, Medal, Ticket, Handshake, BarChart3, CalendarDays, Coins, CreditCard, Plane, History, ListChecks, Undo2, LayoutDashboard, Menu, ReceiptText, Trophy, UserCog, Users, X } from 'lucide-react';
import { Logo } from './logo';
import { sectionForPage, staffAllowed } from '@betpro/shared';
import { ArrowLeftRight, ArrowUpFromLine, Briefcase, Globe2, Percent, PieChart, Target, UsersRound } from 'lucide-react';

const MAIN = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/withdrawals', label: 'Withdrawals', icon: ArrowUpFromLine },
  { href: '/support', label: 'Support', icon: Headset },
  { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { href: '/analytics', label: 'Analytics', icon: LineChart },
  { href: '/matches', label: 'Matches', icon: CalendarDays },
  { href: '/sports', label: 'Sports', icon: Trophy },
  { href: '/competitions', label: 'Leagues', icon: BarChart3 },
  { href: '/users', label: 'Players', icon: Users },
  { href: '/agents', label: 'Agents', icon: Handshake },
  { href: '/bets', label: 'Bets', icon: ReceiptText },
  { href: '/fraud', label: 'Anti-fraud', icon: ShieldCheck },
  { href: '/chat-moderation', label: 'Chat moderation', icon: ShieldAlert },
  { href: '/notifications', label: 'Notifications', icon: Bell },
  { href: '/promotions', label: 'Promotions', icon: Gift },
  { href: '/promotions?type=deposit', label: 'Deposit bonus', icon: Percent },
  { href: '/payments', label: 'Payments (deposits)', icon: CreditCard },
  // Old EcoCash SMS deposits: shown only while some still wait for a decision.
  { href: '/ecocash-deposits', label: 'Old EcoCash deposits', icon: Smartphone },
  { href: '/bonuses', label: 'Bonuses', icon: Coins },
  { href: '/bulk-bonus', label: 'Bulk bonus', icon: Gift },
  { href: '/free-bets', label: 'Free bets', icon: Ticket },
  { href: '/free-spins', label: 'Free spins', icon: Plane },
  { href: '/casino', label: 'Casino', icon: Coins },
  { href: '/aviator', label: 'Aviator (our game)', icon: Plane },
  { href: '/zoom', label: 'Zoom Football', icon: Zap },
  { href: '/virtual-soccer', label: 'Virtual Soccer', icon: MonitorPlay },
  { href: '/refunds', label: 'Loss refunds', icon: Undo2 },
  { href: '/settle-markets', label: 'Settle markets', icon: ListChecks },
  { href: '/agent-competitions', label: 'Agent competitions', icon: Medal },
  { href: '/rewards', label: 'VIP & daily rewards', icon: Crown },
  { href: '/settings', label: 'Betting settings', icon: Settings },
  { href: '/integrations', label: 'Keys & integrations', icon: KeyRound },
  { href: '/audit', label: 'Audit log', icon: History },
];


export type NavBadges = Partial<Record<string, number>>;
/** Staff: what each section allows; null = not staff (sees everything the role allows). */
export type NavAccess = Record<string, 'view' | 'manage'> | null | undefined;

function Links({ pathname, badges = {}, owner = false, access }: { pathname: string; badges?: NavBadges; owner?: boolean; access?: NavAccess }) {
  const item = (l: (typeof MAIN)[number], soon = false) => {
    if (access && !staffAllowed(access, sectionForPage(l.href), 'view')) return null;
    if (l.href === '/ecocash-deposits' && !(badges[l.href] ?? 0) && !pathname.startsWith(l.href)) return null;
    const active = l.href === '/' ? pathname === '/' : pathname.startsWith(l.href);
    const Icon = l.icon;
    return (
      <Link
        key={l.href}
        href={l.href}
        aria-current={active ? 'page' : undefined}
        className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${active ? 'bg-white/10 text-white' : 'text-white/70 hover:bg-white/5 hover:text-white'}`}
      >
        <Icon className="size-4.5" aria-hidden />
        {l.label}
        {(badges[l.href] ?? 0) > 0 && <span className="ml-auto rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white" aria-label={`${badges[l.href]} need attention`}>{badges[l.href]}</span>}
        {soon && <span className="ml-auto rounded bg-white/10 px-1.5 text-[10px] uppercase tracking-wide text-white/60">soon</span>}
      </Link>
    );
  };
  return (
    <>
      <div className="space-y-0.5">
        {MAIN.flatMap((l) => (l.href === '/analytics' && owner ? [item(l), item({ href: '/finance', label: 'Business finance', icon: Landmark }), item({ href: '/partner-requests', label: 'Partner requests', icon: Handshake }), item({ href: '/partner-investments', label: 'Partner investments', icon: Coins }), item({ href: '/revenue-share', label: 'Revenue share', icon: PieChart }), item({ href: '/countries', label: 'Countries', icon: Globe2 }), item({ href: '/careers', label: 'Job applications', icon: Briefcase }), item({ href: '/workers', label: 'Workers', icon: Target }), item({ href: '/staff', label: 'Staff & roles', icon: UsersRound })] : [item(l)]))}
      </div>
      <p className="mt-6 px-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-white/40">You</p>
      {item({ href: '/account', label: 'My account', icon: UserCog })}
    </>
  );
}

/** The page being shown, or the one just clicked (lit up at once, before it has loaded). */
function useActivePath() {
  const current = usePathname();
  const target = useNavTarget();
  return target?.pathname ?? current;
}

export function Sidebar({ badges, owner, access }: { badges?: NavBadges; owner?: boolean; access?: NavAccess }) {
  const pathname = useActivePath();
  return (
    <aside className="hidden w-60 shrink-0 flex-col bg-navy-900 p-4 lg:flex">
      <div className="px-3 py-2"><Logo light /></div>
      <nav className="mt-6" aria-label="Admin"><Links pathname={pathname} badges={badges} owner={owner} access={access} /></nav>
    </aside>
  );
}

export function MobileNav({ badges, owner, access }: { badges?: NavBadges; owner?: boolean; access?: NavAccess }) {
  const pathname = useActivePath();
  const [open, setOpen] = useState(false);
  // Close as soon as an item is clicked (the item lights up, the page follows).
  useEffect(() => setOpen(false), [pathname]);
  return (
    <>
      <button onClick={() => setOpen(true)} className="grid size-9 place-items-center rounded-lg hover:bg-surface lg:hidden" aria-label="Open menu">
        <Menu className="size-5" />
      </button>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Admin menu">
          <button className="absolute inset-0 bg-black/50" aria-label="Close menu" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 overflow-y-auto bg-navy-900 p-4">
            <div className="flex items-center justify-between px-3 py-2">
              <Logo light />
              <button onClick={() => setOpen(false)} className="text-white/70" aria-label="Close menu"><X className="size-5" /></button>
            </div>
            <nav className="mt-6" aria-label="Admin"><Links pathname={pathname} badges={badges} owner={owner} access={access} /></nav>
          </aside>
        </div>
      )}
    </>
  );
}

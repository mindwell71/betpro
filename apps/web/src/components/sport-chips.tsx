'use client';

import Link from 'next/link';
import { useNavTarget } from '@/lib/nav-target';
import { MonitorPlay, Zap } from 'lucide-react';
import { AviatorIcon, NavigatorIcon } from './aviator-icon';
import { OWN_AVIATOR_PLANE } from './own-aviator-card';
import type { Sport } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';

/** Game tiles shown right after Football. */
const GAMES = [
  { href: '/navigator', label: 'Navigator', Icon: null, bg: 'bg-cyan-600', text: 'text-cyan-700' },
  { href: '/virtual', label: 'Virtual', Icon: MonitorPlay, bg: 'bg-violet-600', text: 'text-violet-700' },
  { href: '/zoom-football', label: 'Zoom Football', Icon: Zap, bg: 'bg-amber-500', text: 'text-amber-700' },
] as const;

const PAGES = ['/aviator', '/live', ...GAMES.map((g) => g.href)];

/**
 * Sports to swipe through: Aviator first (a small red tile), then the sports, with Virtual, Zoom
 * Football and Navigator right after Football (Casino is in the menu). The open one is highlighted.
 */
export function SportChips({ sports, active: current, ownAviator = null }: { sports: Sport[]; active?: string; ownAviator?: string | null }) {
  // A tapped tile is highlighted at once, while its page loads.
  const target = useNavTarget();
  const active = target ? (/^\/sports\/([^/]+)/.exec(target.pathname)?.[1] ?? (PAGES.includes(target.pathname) ? target.pathname.slice(1) : undefined)) : current;
  if (sports.length === 0) return null;
  const hasFootball = sports.some((s) => s.slug === 'football');
  return (
    <nav aria-label="Choose a sport" className="border-b border-line bg-white lg:hidden">
      <ul className="no-scrollbar flex gap-1 overflow-x-auto px-3 py-2">
        {/* BetProStar's own Aviator first, left of Aviator Studio's (only while it is switched on in admin). */}
        {ownAviator && (
          <li className="shrink-0">
            <Link href={`/casino/play/BPS-aviator?name=${encodeURIComponent(ownAviator)}`} className="group flex w-[4.5rem] flex-col items-center gap-1 rounded-xl px-1 py-1.5 text-center" data-testid="own-aviator-chip">
              <span className="grid size-11 place-items-center overflow-hidden rounded-2xl bg-[radial-gradient(circle_at_50%_120%,#9f1239_0%,#1a0508_60%,#07070a_100%)] shadow-sm shadow-red-900/30 ring-2 ring-go-600 transition group-hover:opacity-90" aria-hidden>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={OWN_AVIATOR_PLANE} alt="" data-testid="own-aviator-chip-plane" className="w-[88%]" />
              </span>
              <span className="line-clamp-2 w-full text-[10px] font-bold leading-[1.1] text-red-600">{ownAviator}</span>
            </Link>
          </li>
        )}
        <li className="shrink-0">
          <Link href="/aviator" aria-current={active === 'aviator' ? 'page' : undefined} className="group flex w-[4.5rem] flex-col items-center gap-1 rounded-xl px-1 py-1.5 text-center">
            <AviatorIcon className="grid size-11 place-items-center rounded-2xl shadow-sm shadow-red-900/30 transition group-hover:opacity-90" planeClassName="size-5" />
            <span className="w-full truncate text-[11px] font-bold leading-tight text-red-600">Aviator</span>
          </Link>
        </li>
        {sports.flatMap((s, i) => {
          const on = active === s.slug;
          const tile = (
            <li key={s.slug} className="shrink-0">
              <Link
                href={`/sports/${s.slug}`}
                aria-current={on ? 'page' : undefined}
                className="group flex w-[4.5rem] flex-col items-center gap-1 rounded-xl px-1 py-1.5 text-center lg:w-24"
              >
                <span
                  className={`grid size-11 place-items-center rounded-2xl text-xl transition lg:size-13 lg:text-2xl ${
                    on ? 'bg-go-600 shadow-md shadow-go-600/30 ring-2 ring-go-600 ring-offset-2' : 'bg-surface group-hover:bg-go-50'
                  }`}
                  aria-hidden
                >
                  {sportEmoji(s.icon)}
                </span>
                <span className={`w-full truncate text-[11px] leading-tight lg:text-[13px] ${on ? 'font-bold text-go-700' : 'font-semibold text-ink/80'}`}>{s.name}</span>
              </Link>
            </li>
          );
          // The games go right after Football (after the first sport if there is no football).
          const gamesHere = hasFootball ? s.slug === 'football' : i === 0;
          return gamesHere ? [tile, ...GAMES.map((g) => <GameTile key={g.href} game={g} on={active === g.href.slice(1)} />)] : [tile];
        })}
      </ul>
    </nav>
  );
}

function GameTile({ game: g, on }: { game: (typeof GAMES)[number]; on: boolean }) {
  return (
    <li className="shrink-0">
      <Link href={g.href} aria-current={on ? 'page' : undefined} className="group flex min-w-[4.5rem] flex-col items-center gap-1 rounded-xl px-1 py-1.5 text-center">
        {g.Icon ? (
          <span className={`grid size-11 place-items-center rounded-2xl text-white shadow-sm transition group-hover:brightness-110 ${g.bg} ${on ? 'ring-2 ring-go-600 ring-offset-2' : ''}`} aria-hidden>
            <g.Icon className="size-5" />
          </span>
        ) : (
          <NavigatorIcon className={`grid size-11 place-items-center rounded-2xl shadow-sm transition group-hover:brightness-110 ${on ? 'ring-2 ring-go-600 ring-offset-2' : ''}`} iconClassName="size-5" />
        )}
        <span className={`whitespace-nowrap text-[11px] font-bold leading-tight ${g.text}`}>{g.label}</span>
      </Link>
    </li>
  );
}

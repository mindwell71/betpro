'use client';

import Link from 'next/link';
import { useNavTarget } from '@/lib/nav-target';
import { Plane } from 'lucide-react';
import type { Sport } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';

/** Sports to swipe through (Aviator first, as a small red tile): an icon tile with the name under it; the open sport is green. */
export function SportChips({ sports, active: current }: { sports: Sport[]; active?: string }) {
  // A tapped sport turns green at once, while its matches load.
  const target = useNavTarget();
  const active = target ? (/^\/sports\/([^/]+)/.exec(target.pathname)?.[1] ?? (target.pathname === '/aviator' ? 'aviator' : target.pathname === '/live' ? 'live' : undefined)) : current;
  if (sports.length === 0) return null;
  return (
    <nav aria-label="Choose a sport" className="border-b border-line bg-white lg:hidden">
      <ul className="no-scrollbar flex gap-1 overflow-x-auto px-3 py-2">
        <li className="shrink-0">
          <Link href="/aviator" aria-current={active === 'aviator' ? 'page' : undefined} className="group flex w-[4.5rem] flex-col items-center gap-1 rounded-xl px-1 py-1.5 text-center">
            <span className="grid size-11 place-items-center rounded-2xl bg-red-600 text-white shadow-sm shadow-red-900/30 transition group-hover:bg-red-500" aria-hidden>
              <Plane className="size-5 -rotate-45" />
            </span>
            <span className="w-full truncate text-[11px] font-bold leading-tight text-red-600">Aviator</span>
          </Link>
        </li>
        {sports.map((s) => {
          const on = active === s.slug;
          return (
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
        })}
      </ul>
    </nav>
  );
}

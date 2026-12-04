import Link from 'next/link';
import type { Sport } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';

/** Sports to swipe through: an icon tile with the name under it; the open sport is green. */
export function SportChips({ sports, active }: { sports: Sport[]; active?: string }) {
  if (sports.length === 0) return null;
  return (
    <nav aria-label="Choose a sport" className="border-b border-line bg-white lg:rounded-2xl lg:border">
      <ul className="no-scrollbar flex gap-1 overflow-x-auto px-3 py-2">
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

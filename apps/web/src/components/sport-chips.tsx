import Link from 'next/link';
import type { Sport } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';

export function SportChips({ sports, active }: { sports: Sport[]; active?: string }) {
  return (
    <div className="no-scrollbar flex gap-1.5 overflow-x-auto border-b border-line bg-white px-4 py-2 lg:rounded-2xl lg:border">
      <Link
        href="/live"
        className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-sm font-semibold ${
          active === 'live' ? 'border-red-300 bg-red-100' : 'border-red-200 bg-red-50'
        }`}
      >
        <span className="size-2 rounded-full bg-red-500" aria-hidden /> Live
      </Link>
      <Link href="/casino" className="flex shrink-0 items-center gap-2 rounded-full border border-line px-3 py-1 text-sm font-semibold hover:bg-surface">
        <span aria-hidden>✈️</span> Crash games
      </Link>
      {sports.map((s) => (
        <Link
          key={s.slug}
          href={`/sports/${s.slug}`}
          className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-sm font-semibold ${
            active === s.slug ? 'border-brand-500 bg-brand-50 text-brand-600' : 'border-line hover:bg-surface'
          }`}
        >
          <span aria-hidden>{sportEmoji(s.icon)}</span> {s.name}
        </Link>
      ))}
    </div>
  );
}

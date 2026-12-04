import Link from 'next/link';
import type { Sport } from '@betpro/shared';
import { sportEmoji } from '@/lib/sports';

export function DesktopSidebar({ sports }: { sports: Sport[] }) {
  return (
    <aside className="hidden lg:block">
      <nav className="sticky top-[5.25rem] rounded-2xl border border-line bg-white p-2" aria-label="Sports">
        <Link href="/live" className="flex items-center gap-3 rounded-xl px-3 py-2.5 font-semibold hover:bg-surface">
          <span className="size-2 rounded-full bg-red-500" aria-hidden /> Live now
        </Link>
        <p className="px-3 pb-1 pt-3 text-xs font-bold uppercase tracking-wide text-muted">Sports</p>
        {sports.length === 0 && <p className="px-3 py-2 text-sm text-muted">Sports list unavailable</p>}
        {sports.map((s) => (
          <Link key={s.slug} href={`/sports/${s.slug}`} className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-surface">
            <span aria-hidden>{sportEmoji(s.icon)}</span>
            <span className="font-medium">{s.name}</span>
            {s.eventCount > 0 && <span className="ml-auto text-xs text-muted">{s.eventCount}</span>}
          </Link>
        ))}
      </nav>
    </aside>
  );
}

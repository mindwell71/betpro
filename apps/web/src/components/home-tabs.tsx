import Link from 'next/link';
import { HOME_TABS, type HomeTab } from '@/lib/sports';

export function HomeTabs({ active, basePath = '/' }: { active: HomeTab; basePath?: string }) {
  return (
    <nav className="no-scrollbar flex gap-1.5 overflow-x-auto px-4 lg:px-0" aria-label="Match filters">
      {HOME_TABS.map((t) => {
        const isActive = t.key === active;
        return (
          <Link
            key={t.key}
            href={`${basePath}?tab=${t.key}`}
            scroll={false}
            aria-current={isActive ? 'page' : undefined}
            className={`flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-1.5 text-sm font-semibold transition-colors ${
              isActive ? 'bg-brand-600 text-white shadow-sm shadow-brand-600/30' : 'bg-brand-50 text-ink hover:bg-brand-100'
            }`}
          >
            {t.key === 'live' && <span className={`size-2 rounded-full ${isActive ? 'bg-white' : 'bg-red-400'}`} aria-hidden />}
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

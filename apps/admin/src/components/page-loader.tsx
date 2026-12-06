'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { setNavTarget, useNavTarget } from '@/lib/nav-target';

/** The loading bar never stays longer than this; the placeholders wait for the page (15 s at most). */
const BAR_MS = 3000;

/**
 * Instant feedback for every click on a link in the admin panel: a thin blue bar along the top
 * at once, the clicked menu item highlighted at once (see nav-target), and grey placeholders
 * instead of the old page until the new one has arrived.
 */
export function PageLoader() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [loading, setLoading] = useState(false);

  // New page shown: done.
  useEffect(() => {
    setLoading(false);
    setNavTarget(null);
  }, [pathname, search]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // Capture phase: runs before Next.js handles the link.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || !a.href || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith('/admin')) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      setLoading(true);
      setNavTarget(url);
    };
    const onPop = () => setNavTarget(null);
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPop);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPop);
    };
  }, []);

  useEffect(() => {
    if (!loading) return;
    const bar = setTimeout(() => setLoading(false), BAR_MS);
    const giveUp = setTimeout(() => setNavTarget(null), 15_000);
    return () => {
      clearTimeout(bar);
      clearTimeout(giveUp);
    };
  }, [loading]);

  if (!loading) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[90] h-[3px] overflow-hidden bg-brand-600/20" role="status" aria-label="Loading page">
      <span className="page-progress block h-full w-1/3 rounded-full bg-brand-600" aria-hidden />
    </div>
  );
}

/** Grey placeholders in place of the old page while another page opens (filters on the same page keep it). */
export function PageSkeleton() {
  const target = useNavTarget();
  const pathname = usePathname();
  if (!target || target.pathname === pathname) return null;
  return (
    <div data-nav-skeleton className="space-y-3" role="status" aria-label="Opening page" aria-busy="true">
      <div className="skeleton h-8 w-56 rounded-lg" />
      <div className="skeleton h-4 w-96 max-w-full rounded" />
      <div className="grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton h-20 rounded-xl" />
        ))}
      </div>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="skeleton h-11 rounded-lg" />
      ))}
    </div>
  );
}

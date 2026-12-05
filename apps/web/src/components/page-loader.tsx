'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { setNavTarget, useSkeletonShowing } from '@/lib/nav-target';

/** Never show the spinner longer than this, even if a page is slow. */
const MAX_MS = 3000;

/**
 * Page-change loader: a thin blue bar along the top that appears as soon as an internal link is
 * tapped, while the tapped button lights up at once (see nav-target). It goes when the new page
 * has opened (at most 3 seconds).
 */
export function PageLoader() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [loading, setLoading] = useState(false);
  // Also shown while the new page's placeholders are on screen.
  const skeleton = useSkeletonShowing();
  const [capped, setCapped] = useState(false);
  const visible = (loading || skeleton) && !capped;

  // New page rendered: hide.
  useEffect(() => {
    setLoading(false);
    setNavTarget(null);
  }, [pathname, search]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // Runs in the capture phase, before Next.js's link handler marks the click as handled.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || !a.href || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      // Same page (or just a #section on it): nothing to load.
      if (url.pathname === location.pathname && url.search === location.search) return;
      // Files and API routes served directly, not pages.
      if (url.pathname.startsWith('/chat/image/') || url.pathname.startsWith('/api/')) return;
      setLoading(true);
      setNavTarget(url);
    };
    // Back/forward: forget the tapped target.
    const onPop = () => setNavTarget(null);
    window.addEventListener('popstate', onPop);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPop);
    };
  }, []);

  const busy = loading || skeleton;
  useEffect(() => {
    if (!busy) {
      setCapped(false);
      return;
    }
    // The bar goes after 3 s; the placeholders stay until the page arrives (15 s at most).
    const t = setTimeout(() => {
      setLoading(false);
      setCapped(true);
    }, MAX_MS);
    const giveUp = setTimeout(() => setNavTarget(null), 15_000);
    return () => {
      clearTimeout(t);
      clearTimeout(giveUp);
    };
  }, [busy]);

  if (!visible) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[90] h-[3px] overflow-hidden bg-brand-600/20" role="status" aria-label="Loading page">
      <span className="page-progress block h-full w-1/3 rounded-full bg-brand-600" aria-hidden />
    </div>
  );
}

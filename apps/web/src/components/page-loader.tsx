'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

/** Never show the spinner longer than this, even if a page is slow. */
const MAX_MS = 3000;

/**
 * Page-change loader: a small spinning incomplete circle that appears as soon as an internal
 * link is tapped and disappears when the new page has rendered (at most 3 seconds).
 */
export function PageLoader() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [loading, setLoading] = useState(false);

  // New page rendered: hide.
  useEffect(() => setLoading(false), [pathname, search]);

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
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => setLoading(false), MAX_MS);
    return () => clearTimeout(t);
  }, [loading]);

  if (!loading) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[90] grid place-items-center" role="status" aria-label="Loading page">
      <span className="grid size-14 place-items-center rounded-full bg-white/90 shadow-lg ring-1 ring-line">
        <span className="page-spinner block size-8 rounded-full border-[3px] border-brand-100 border-t-brand-600" aria-hidden />
      </span>
    </div>
  );
}

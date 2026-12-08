'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { setNavTarget } from '@/lib/nav-target';

/** Pages loaded ahead open at once: the spinner only shows if a page takes longer than this. */
const SHOW_AFTER_MS = 150;
/** Never shown longer than this, even if a page is slow. */
const MAX_MS = 3000;

/**
 * Page changes go straight to the new page (no placeholders). The tapped button lights up at once
 * (see nav-target), and if the page needs a moment, a small spinning incomplete circle shows until
 * it opens.
 */
export function PageLoader() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [visible, setVisible] = useState(false);

  // New page shown: done.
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

  useEffect(() => {
    if (!loading) {
      setVisible(false);
      return;
    }
    const show = setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    const hide = setTimeout(() => {
      setLoading(false);
      setNavTarget(null);
    }, MAX_MS);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [loading]);

  if (!visible) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[90] grid place-items-center" role="status" aria-label="Loading page">
      <span className="grid size-11 place-items-center rounded-full bg-card/90 shadow-lg ring-1 ring-line">
        <span className="page-spinner block size-6 rounded-full border-[3px] border-brand-100 border-t-brand-600" aria-hidden />
      </span>
    </div>
  );
}

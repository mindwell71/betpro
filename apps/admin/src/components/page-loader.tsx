'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { setNavTarget } from '@/lib/nav-target';

/** The spinner never stays longer than this. */
const BAR_MS = 3000;

/**
 * Instant feedback for every click on a link in the admin panel: the clicked menu item lights up
 * at once (see nav-target) and the panel goes straight to the new page; if it needs a moment, a
 * small spinning incomplete circle shows until it opens (no placeholders).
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
    if (!loading) {
      setVisible(false);
      return;
    }
    // Only if the page needs a moment (fast pages show no spinner at all).
    const show = setTimeout(() => setVisible(true), 150);
    const bar = setTimeout(() => setLoading(false), BAR_MS);
    const giveUp = setTimeout(() => setNavTarget(null), 15_000);
    return () => {
      clearTimeout(show);
      clearTimeout(bar);
      clearTimeout(giveUp);
    };
  }, [loading]);

  if (!visible) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[90] grid place-items-center" role="status" aria-label="Loading page">
      <span className="grid size-11 place-items-center rounded-full bg-white/90 shadow-lg ring-1 ring-line">
        <span className="page-spinner block size-6 rounded-full border-[3px] border-brand-100 border-t-brand-600" aria-hidden />
      </span>
    </div>
  );
}

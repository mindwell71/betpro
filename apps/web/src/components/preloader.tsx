'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { PrefetchKind } from 'next/dist/client/components/router-reducer/router-reducer-types';

/** Every page loaded ahead again this often (kept in step with experimental.staleTimes.dynamic in next.config.ts)… */
const REFRESH_MS = 60_000;
/** …and the most used ones (Home, Live, Upcoming) twice as often, so their prices and scores stay fresh. */
const ESSENTIAL_MS = 30_000;
/** After a page refresh (which empties them), every page again at most this often; otherwise just the essentials. */
const FULL_GAP_MS = 20_000;
/** Nothing is loaded ahead after this long without a touch, scroll or key (a phone left open costs no data). */
const IDLE_MS = 3 * 60_000;
/** On Data Saver or a very slow line, only these few are loaded ahead. */
const ESSENTIAL = ['/', '/live', '/upcoming'];

/**
 * Loads the main pages in the background once the site has opened, so tapping one shows it at
 * once (no waiting for the server). Prices and scores change, so while someone is using the site
 * the copies are refreshed (Home, Live, Upcoming every 30 s, the rest every 60 s); pages refresh
 * themselves as usual after opening. Nothing is loaded while the site is hidden or left idle.
 */
export function Preloader({ signedIn }: { signedIn: boolean }) {
  const router = useRouter();
  useEffect(() => {
    // Can be switched off on a device (localStorage "bps-preload" = "off"), e.g. to test slow pages.
    try {
      if (localStorage.getItem('bps-preload') === 'off') return;
    } catch {
      /* storage blocked: load ahead as usual */
    }
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const light = Boolean(conn?.saveData) || /(^|-)2g$/.test(conn?.effectiveType ?? '');
    const all = light
      ? ESSENTIAL
      : [
          ...ESSENTIAL,
          '/?tab=live',
          '/?tab=top',
          '/?tab=upcoming',
          '/?tab=leagues',
          '/?tab=countries',
          '/sports',
          '/promotions',
          ...(signedIn ? ['/my-bets', '/notifications'] : []),
        ];
    let active = Date.now();
    let lastFull = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const essentials = setInterval(() => {
      if (usable() && Date.now() - lastFull >= ESSENTIAL_MS - 1000) prefetch(ESSENTIAL);
    }, ESSENTIAL_MS);
    const usable = () => document.visibilityState === 'visible' && Date.now() - active < IDLE_MS;
    const prefetch = (pages: string[]) => {
      for (const p of pages) router.prefetch(p, { kind: PrefetchKind.FULL });
    };
    const loadAll = () => {
      if (usable()) {
        prefetch(all);
        lastFull = Date.now();
      }
      clearTimeout(timer);
      timer = setTimeout(loadAll, REFRESH_MS);
    };
    // A page refreshed itself (live scores…), which empties what was loaded ahead: load it again.
    const onRefreshed = () =>
      setTimeout(() => {
        if (!usable()) return;
        if (Date.now() - lastFull >= FULL_GAP_MS) loadAll();
        else prefetch(ESSENTIAL);
      }, 1500);
    const wake = () => {
      const wasIdle = Date.now() - active >= IDLE_MS;
      active = Date.now();
      if (wasIdle) loadAll();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        active = Date.now();
        loadAll();
      }
    };
    // Start once the page itself has finished and the browser is idle (never slows the first view).
    const idle = (cb: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(cb, { timeout: 3000 }) : setTimeout(cb, 1500));
    let started = false;
    let second: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      if (started) return;
      started = true;
      idle(loadAll);
      // A request made while the page opens (e.g. a server action) can cancel the pages being
      // loaded ahead; a second pass shortly after fetches only what was lost (loaded ones are kept).
      second = setTimeout(() => {
        if (usable()) prefetch(all);
      }, 5000);
    };
    // Also start after a few seconds at the latest: one slow picture or file can hold back the
    // browser's "load" signal for a long time on a poor connection.
    const fallback = setTimeout(start, 4000);
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
    window.addEventListener('bps:refreshed', onRefreshed);
    document.addEventListener('visibilitychange', onVisible);
    for (const e of ['pointerdown', 'keydown', 'scroll'] as const) window.addEventListener(e, wake, { passive: true });
    return () => {
      clearTimeout(timer);
      clearTimeout(fallback);
      clearTimeout(second);
      clearInterval(essentials);
      window.removeEventListener('load', start);
      window.removeEventListener('bps:refreshed', onRefreshed);
      document.removeEventListener('visibilitychange', onVisible);
      for (const e of ['pointerdown', 'keydown', 'scroll'] as const) window.removeEventListener(e, wake);
    };
  }, [router, signedIn]);
  return null;
}

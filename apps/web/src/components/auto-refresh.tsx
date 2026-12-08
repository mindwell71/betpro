'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** No refresh after this long without a touch, scroll or key: a phone left open costs no data. */
const IDLE_MS = 3 * 60_000;

/**
 * Re-fetches the page data every few seconds (live scores and odds), but only while someone is
 * looking: never in a hidden tab, never on a phone left idle, and half as often with data saver on.
 * Coming back to the page fetches the latest straight away if it is out of date.
 */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const saveData = Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
    const every = seconds * 1000 * (saveData ? 2 : 1);
    let last = Date.now();
    let active = Date.now();
    const refresh = () => {
      last = Date.now();
      router.refresh();
      // A refresh empties the pages loaded ahead: the preloader loads them again.
      window.dispatchEvent(new Event('bps:refreshed'));
    };
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - active > IDLE_MS) return;
      if (Date.now() - last >= every) refresh();
    };
    const wake = () => {
      const wasIdle = Date.now() - active > IDLE_MS;
      active = Date.now();
      if (wasIdle && Date.now() - last >= every) refresh();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      active = Date.now();
      if (Date.now() - last >= every) refresh();
    };
    const t = setInterval(tick, Math.min(every, 5_000));
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, wake, { passive: true });
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      for (const e of events) window.removeEventListener(e, wake);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [router, seconds]);
  return null;
}

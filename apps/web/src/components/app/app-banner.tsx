'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BellRing, X } from 'lucide-react';
import { usePwa } from './pwa';

const KEY = 'betpro.appBanner.dismissed';

/** One small, dismissible invitation to install the app / turn on notifications. */
export function AppBanner() {
  const { standalone } = usePwa();
  const [show, setShow] = useState(false);
  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(KEY) === '1';
    } catch {
      /* storage unavailable */
    }
    const pushOn = 'Notification' in window && Notification.permission === 'granted';
    setShow(!dismissed && !(standalone && pushOn));
  }, [standalone]);
  if (!show) return null;
  const dismiss = () => {
    setShow(false);
    try {
      window.localStorage.setItem(KEY, '1');
    } catch {
      /* storage unavailable */
    }
  };
  return (
    <div className="mx-4 mt-3 flex items-center gap-3 rounded-2xl bg-navy-900 px-3 py-2.5 text-sm text-white lg:mx-0 lg:mt-0 lg:mb-4">
      <BellRing className="size-5 shrink-0 text-green-400" aria-hidden />
      <p className="min-w-0 flex-1">Get the BetProStar app and notifications for wins and messages.</p>
      <Link href="/notifications#app" className="shrink-0 rounded-lg bg-go-600 px-3 py-1.5 font-bold">Set up</Link>
      <button onClick={dismiss} aria-label="Dismiss" className="grid size-8 shrink-0 place-items-center rounded-lg hover:bg-white/10">
        <X className="size-4" />
      </button>
    </div>
  );
}

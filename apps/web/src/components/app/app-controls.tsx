'use client';

import { BellOff, BellRing, Download, Share, SquarePlus } from 'lucide-react';
import { subscribePushAction, unsubscribePushAction } from '@/app/push/actions';
import { usePush, usePwa } from './pwa';

/** "Install app" + "Turn on notifications" for the account and notifications pages. */
export function AppControls({ signedIn }: { signedIn: boolean }) {
  const { standalone, ios, canInstall, install } = usePwa();
  const push = usePush(subscribePushAction, unsubscribePushAction);
  const btn = 'inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold';
  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-line" aria-labelledby="app-title">
      <h2 id="app-title" className="font-bold">BetProStar app</h2>
      <div>
        {standalone ? (
          <p className="text-sm text-green-700">✓ You are using the installed BetProStar app.</p>
        ) : canInstall ? (
          <button onClick={() => void install()} className={`${btn} bg-brand-600 text-white`}>
            <Download className="size-4" aria-hidden /> Install BetProStar app
          </button>
        ) : ios ? (
          <p className="text-sm">
            To install on iPhone: tap <Share className="inline size-4 align-text-bottom" aria-label="Share" /> <b>Share</b>, then <SquarePlus className="inline size-4 align-text-bottom" aria-hidden /> <b>Add to Home Screen</b>.
          </p>
        ) : (
          <p className="text-sm text-muted">To install, open your browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>
        )}
      </div>
      {signedIn && (
        <div className="border-t border-line pt-3">
          {push.state === 'on' ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-green-700">✓ Notifications are on for this device.</p>
              <button onClick={() => void push.disable()} className={`${btn} bg-surface ring-1 ring-line`}>
                <BellOff className="size-4" aria-hidden /> Turn off
              </button>
            </div>
          ) : push.state === 'off' ? (
            <button onClick={() => void push.enable()} className={`${btn} bg-go-600 text-white`}>
              <BellRing className="size-4" aria-hidden /> Turn on notifications
            </button>
          ) : push.state === 'blocked' ? (
            <p className="text-sm text-amber-700">Notifications are blocked for BetProStar. Allow them in your browser or phone settings, then come back.</p>
          ) : push.state === 'needs-install' ? (
            <p className="text-sm">On iPhone, add BetProStar to your Home Screen first (see above), open it from there, then turn on notifications.</p>
          ) : push.state === 'unsupported' ? (
            <p className="text-sm text-muted">This browser can’t show notifications. Try Chrome, Edge, Firefox or Safari.</p>
          ) : push.state === 'unavailable' ? (
            <p className="text-sm text-muted">Notifications will be available soon.</p>
          ) : null}
          {push.error && <p role="alert" className="mt-2 text-sm text-red-700">{push.error}</p>}
          <p className="mt-2 text-xs text-muted">We notify you about wins, deposits, bonuses, messages and news from BetProStar.</p>
        </div>
      )}
    </section>
  );
}

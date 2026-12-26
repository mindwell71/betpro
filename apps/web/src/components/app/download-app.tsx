'use client';

import { useState } from 'react';
import { CheckCircle2, Download, EllipsisVertical, Share, SquarePlus, X } from 'lucide-react';
import { usePwa } from './pwa';

/**
 * A clear "Download app" button. Where the browser can install the app, one tap installs it;
 * otherwise (iPhone Safari, browsers without the prompt) it shows the steps to add it.
 */
export function DownloadAppButton() {
  const { standalone, ios, canInstall, install } = usePwa();
  const [help, setHelp] = useState(false);
  const [done, setDone] = useState(false);

  if (standalone || done)
    return (
      <p className="flex items-center gap-2 rounded-2xl bg-green-50 px-4 py-3 text-sm font-bold text-green-800 ring-1 ring-green-200" data-testid="app-installed">
        <CheckCircle2 className="size-5" aria-hidden /> {standalone ? 'You are using the BetProStar app.' : 'BetProStar app installed: open it from your home screen.'}
      </p>
    );

  return (
    <section className="rounded-2xl bg-gradient-to-br from-brand-600 to-[#0b2a7a] p-4 text-white shadow-sm" aria-labelledby="download-app-title">
      <div className="flex items-center gap-3">
        <img src="/icons/icon-192.png" alt="" width={48} height={48} className="size-12 shrink-0 rounded-xl bg-white" />
        <div className="min-w-0 flex-1">
          <h2 id="download-app-title" className="font-black">Download the BetProStar app</h2>
          <p className="text-xs text-white/80">Faster betting, live scores and win alerts on your home screen. Free, no app store needed.</p>
        </div>
      </div>
      <button
        type="button"
        onClick={async () => {
          if (canInstall) {
            if (await install()) setDone(true);
          } else setHelp((h) => !h);
        }}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-go-600 py-3 font-black text-white hover:bg-go-700"
        aria-expanded={canInstall ? undefined : help}
      >
        <Download className="size-5" aria-hidden /> Download app
      </button>
      {help && !canInstall && (
        <div role="region" aria-label="How to install" className="relative mt-3 rounded-xl bg-white p-3 text-sm text-ink">
          <button type="button" onClick={() => setHelp(false)} className="absolute right-2 top-2 rounded p-1 text-muted" aria-label="Close">
            <X className="size-4" aria-hidden />
          </button>
          {ios ? (
            <ol className="list-decimal space-y-1 pl-5">
              <li>
                Tap <Share className="inline size-4 align-text-bottom" aria-label="Share" /> <b>Share</b> at the bottom of Safari.
              </li>
              <li>
                Choose <SquarePlus className="inline size-4 align-text-bottom" aria-hidden /> <b>Add to Home Screen</b>, then <b>Add</b>.
              </li>
              <li>Open BetProStar from your home screen.</li>
            </ol>
          ) : (
            <ol className="list-decimal space-y-1 pl-5">
              <li>
                Tap the browser menu <EllipsisVertical className="inline size-4 align-text-bottom" aria-label="menu" /> (top right in Chrome).
              </li>
              <li>
                Choose <b>Install app</b> or <b>Add to Home screen</b>, then <b>Install</b>.
              </li>
              <li>Open BetProStar from your home screen.</li>
            </ol>
          )}
        </div>
      )}
    </section>
  );
}

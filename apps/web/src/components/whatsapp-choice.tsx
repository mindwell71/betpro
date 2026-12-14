'use client';

import { useEffect, useState } from 'react';

/** Android "intent" link that opens a WhatsApp group link in one particular app, falling back to the normal link. */
export function whatsappIntent(url: string, pkg: 'com.whatsapp' | 'com.whatsapp.w4b') {
  const u = new URL(url);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=${pkg};S.browser_fallback_url=${encodeURIComponent(url)};end`;
}

/**
 * Lets players pick which WhatsApp opens the group link: WhatsApp Messenger or WhatsApp Business.
 * Choosing the app only works on Android; elsewhere the link opens the WhatsApp app the phone has.
 */
export function WhatsappChoice({ url }: { url: string }) {
  const [android, setAndroid] = useState(false);
  useEffect(() => setAndroid(/android/i.test(navigator.userAgent)), []);
  const btn = 'flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold';
  return (
    <section aria-label="Join our WhatsApp group" className="mt-6 w-full max-w-sm rounded-2xl bg-white/10 p-4">
      <p className="text-sm font-semibold">Get updates in our WhatsApp group</p>
      <p className="mt-0.5 text-xs text-white/75">Choose the WhatsApp you use:</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <a href={android ? whatsappIntent(url, 'com.whatsapp') : url} target="_blank" rel="noopener noreferrer" className={`${btn} bg-[#25d366] text-white`}>
          <WaIcon /> WhatsApp
        </a>
        <a href={android ? whatsappIntent(url, 'com.whatsapp.w4b') : url} target="_blank" rel="noopener noreferrer" className={`${btn} bg-white text-[#128c7e]`}>
          <WaIcon /> WhatsApp Business
        </a>
      </div>
      {!android && <p className="mt-2 text-[11px] text-white/70">On iPhone and computers the link opens the WhatsApp app you have installed.</p>}
    </section>
  );
}

function WaIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.4.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.3Z" />
    </svg>
  );
}

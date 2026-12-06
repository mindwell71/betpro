'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

const GLYPH =
  'M16 3C8.8 3 3 8.7 3 15.8c0 2.5.7 4.9 2 7L3 29l6.4-2c2 1.1 4.3 1.7 6.6 1.7 7.2 0 13-5.7 13-12.8S23.2 3 16 3zm0 23.4c-2.1 0-4.2-.6-6-1.7l-.4-.3-3.8 1.2 1.2-3.7-.3-.4c-1.2-1.8-1.8-3.8-1.8-5.9C4.9 9.8 9.9 4.9 16 4.9s11.1 4.9 11.1 10.9S22.1 26.4 16 26.4zm6.1-8.1c-.3-.2-2-1-2.3-1.1-.3-.1-.5-.2-.8.2-.2.3-.9 1.1-1.1 1.3-.2.2-.4.3-.7.1-.3-.2-1.4-.5-2.7-1.7-1-.9-1.7-2-1.9-2.3-.2-.3 0-.5.2-.7l.5-.6c.2-.2.2-.4.3-.6.1-.2 0-.5 0-.6l-1.1-2.6c-.3-.7-.6-.6-.8-.6h-.7c-.2 0-.6.1-.9.4-.3.3-1.2 1.2-1.2 2.9s1.2 3.4 1.4 3.6c.2.2 2.4 3.7 5.9 5.1 2.9 1.1 3.5.9 4.1.9.6-.1 2-.8 2.3-1.6.3-.8.3-1.5.2-1.6-.1-.2-.3-.2-.6-.4z';

const Logo = ({ className }: { className: string }) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden>
    <path fill="currentColor" d={GLYPH} />
  </svg>
);

/** Android app ids: WhatsApp (Messenger) and WhatsApp Business. */
const APPS = [
  { id: 'com.whatsapp', name: 'WhatsApp', note: 'The usual WhatsApp' },
  { id: 'com.whatsapp.w4b', name: 'WhatsApp Business', note: 'If you use WhatsApp Business' },
] as const;

/**
 * Android opens the invite in the chosen app; if it is not installed, the normal join page
 * opens instead. Elsewhere (iPhone, computers) an app can't be chosen: the group link opens in
 * whichever WhatsApp is installed.
 */
function linkFor(url: string, appId: string, android: boolean) {
  if (!android) return url;
  const path = url.replace(/^https:\/\//, '');
  return `intent://${path}#Intent;scheme=https;package=${appId};S.browser_fallback_url=${encodeURIComponent(url)};end`;
}

/**
 * Floating "Join our WhatsApp group" button. Tapping it asks which app to join with: WhatsApp or
 * WhatsApp Business. Phones: bottom-left above the bottom bar (the chat button is on the right);
 * computers: bottom-right, above the chat button.
 */
export function WhatsappButton({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const [android, setAndroid] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setAndroid(/Android/i.test(navigator.userAgent)), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onClick = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  return (
    <div ref={box} className="fixed bottom-28 left-3 z-30 lg:bottom-24 lg:left-auto lg:right-6">
      {open && (
        <div role="dialog" aria-label="Join with which WhatsApp?" className="absolute bottom-full left-0 mb-2 w-64 rounded-2xl bg-white p-3 text-ink shadow-xl ring-1 ring-line lg:left-auto lg:right-0">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-bold">Join with which WhatsApp?</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="text-muted hover:text-ink">
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <div className="space-y-1.5">
            {APPS.map((a) => (
              <a
                key={a.id}
                href={linkFor(url, a.id, android)}
                target={android ? undefined : '_blank'}
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-xl bg-surface px-3 py-2 hover:bg-green-50"
              >
                <span className={`grid size-8 shrink-0 place-items-center rounded-full text-white ${a.id === 'com.whatsapp' ? 'bg-[#25d366]' : 'bg-[#128c7e]'}`}>
                  <Logo className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold">{a.name}</span>
                  <span className="block text-xs text-muted">{a.note}</span>
                </span>
              </a>
            ))}
          </div>
          {!android && <p className="mt-2 text-[11px] leading-snug text-muted">On iPhone and computers the group opens in the WhatsApp you have installed.</p>}
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Join our WhatsApp group"
        className="flex items-center gap-1.5 rounded-full bg-[#25d366] py-1 pl-1.5 pr-2.5 text-xs font-bold text-white shadow-md shadow-black/25 transition hover:bg-[#1ebe5a] active:scale-95"
      >
        <Logo className="size-5 shrink-0" />
        <span className="whitespace-nowrap">Join our WhatsApp group</span>
      </button>
    </div>
  );
}

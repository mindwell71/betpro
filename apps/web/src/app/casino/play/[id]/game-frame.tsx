'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, Maximize, Minimize, X } from 'lucide-react';
import { launchGameAction, launchOwnAviatorAction } from '../../actions';

/** Our own Aviator game (not from the casino provider). */
export const OWN_AVIATOR_ID = 'BPS-aviator';

/** Asks the browser for real full screen; quietly does nothing where it is not allowed (iPhone, no tap yet). */
function enterFullscreen() {
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  if (document.fullscreenElement) return;
  try {
    const p = el.requestFullscreen?.({ navigationUI: 'hide' }) ?? el.webkitRequestFullscreen?.();
    if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => {});
  } catch {
    /* not allowed here */
  }
}
function exitFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}

/**
 * The game on its own: it covers the whole screen (no site header, menus, bottom bar, WhatsApp or
 * chat buttons) and asks for the device's full screen. Only a slim bar stays: close, the game's
 * name and a full-screen switch.
 */
export function GameFrame({ gameId, name, mode, signedIn }: { gameId: string; name: string; mode: 'real' | 'demo'; signedIn: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<{ url?: string; error?: string; needsLogin?: boolean }>({});
  const [full, setFull] = useState(false);
  const needsLogin = mode === 'real' && !signedIn;

  useEffect(() => {
    if (needsLogin) return;
    let live = true;
    const device = window.matchMedia('(max-width: 1023px)').matches ? 'mobile' : 'desktop';
    (gameId === OWN_AVIATOR_ID ? launchOwnAviatorAction() : launchGameAction(gameId, mode, device)).then((r) => {
      if (!live) return;
      setState(r.ok ? { url: r.url } : { error: r.message, needsLogin: r.needsLogin });
    });
    return () => {
      live = false;
    };
  }, [gameId, mode, needsLogin]);

  // Everything else on the page is hidden while the game is open; the page does not scroll behind it.
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.gameOpen = 'true';
    enterFullscreen(); // works straight after the tap that opened the game
    const sync = () => setFull(Boolean(document.fullscreenElement));
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => {
      delete html.dataset.gameOpen;
      document.removeEventListener('fullscreenchange', sync);
      exitFullscreen();
    };
  }, []);

  // Our Aviator tells us when the balance changed (update the header) or the session ended (open it again).
  useEffect(() => {
    if (gameId !== OWN_AVIATOR_ID || !state.url) return;
    const origin = new URL(state.url).origin;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || !e.data || typeof e.data !== 'object') return;
      const type = (e.data as { type?: string }).type;
      if (type === 'aviator:balance-changed') router.refresh();
      if (type === 'aviator:session-required')
        void launchOwnAviatorAction().then((r) => setState(r.ok ? { url: r.url } : { error: r.message, needsLogin: r.needsLogin }));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [gameId, state.url, router]);

  const close = useCallback(() => {
    exitFullscreen();
    router.push('/casino');
  }, [router]);

  const here = `/casino/play/${encodeURIComponent(gameId)}?name=${encodeURIComponent(name)}`;
  return (
    <div
      className="fixed inset-0 z-[2147483000] flex flex-col bg-black"
      data-testid="game-screen"
      // The first tap anywhere on the bar or messages turns on full screen if the browser refused it at first.
      onPointerDown={() => enterFullscreen()}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 bg-[#0a1640] px-2 text-white">
        <button type="button" onClick={close} className="grid size-8 place-items-center rounded-full hover:bg-white/10" aria-label="Close game">
          <X className="size-5" aria-hidden />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-center text-sm font-bold">{name}</h1>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (document.fullscreenElement) exitFullscreen();
            else enterFullscreen();
          }}
          className="grid size-8 place-items-center rounded-full hover:bg-white/10"
          aria-label={full ? 'Exit full screen' : 'Full screen'}
        >
          {full ? <Minimize className="size-4" aria-hidden /> : <Maximize className="size-4" aria-hidden />}
        </button>
      </div>
      <div className="relative min-h-0 flex-1 bg-black">
        {needsLogin || state.needsLogin ? (
          <div className="grid size-full place-items-center p-6 text-center text-white">
            <div>
              <p className="text-xl font-black">Log in to play for real money</p>
              <p className="mt-1 text-white/70">Bets and wins use your BetProStar balance.</p>
              <Link href={`/login?next=${encodeURIComponent(here)}`} className="mt-5 inline-block rounded-full bg-[#15803d] px-8 py-3 font-bold">
                Log in
              </Link>
            </div>
          </div>
        ) : state.error ? (
          <div className="grid size-full place-items-center p-6 text-center text-white" role="alert">
            <div>
              <p className="text-xl font-black">This game could not be opened</p>
              <p className="mt-1 text-white/70">{state.error}</p>
              <button type="button" onClick={close} className="mt-5 inline-block rounded-full bg-[#1550e0] px-8 py-3 font-bold">
                Back to the casino
              </button>
            </div>
          </div>
        ) : state.url ? (
          <iframe src={state.url} title={name} className="size-full border-0" allow="autoplay; fullscreen; encrypted-media" allowFullScreen referrerPolicy="no-referrer" />
        ) : (
          <div className="grid size-full place-items-center text-white" role="status">
            <span className="flex items-center gap-2">
              <Loader2 className="size-6 animate-spin" aria-hidden /> Loading {name}…
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

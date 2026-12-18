'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ExternalLink, Loader2 } from 'lucide-react';
import { launchGameAction } from '../../actions';

/** The game, shown inside BetProStar (HZURA's launch address in a frame), with a way back to the lobby. */
export function GameFrame({ gameId, name, mode, signedIn }: { gameId: string; name: string; mode: 'real' | 'demo'; signedIn: boolean }) {
  const [state, setState] = useState<{ url?: string; error?: string; needsLogin?: boolean }>({});
  const needsLogin = mode === 'real' && !signedIn;

  useEffect(() => {
    if (needsLogin) return;
    let live = true;
    const device = window.matchMedia('(max-width: 1023px)').matches ? 'mobile' : 'desktop';
    launchGameAction(gameId, mode, device).then((r) => {
      if (!live) return;
      setState(r.ok ? { url: r.url } : { error: r.message, needsLogin: r.needsLogin });
    });
    return () => {
      live = false;
    };
  }, [gameId, mode, needsLogin]);

  const here = `/casino/play/${encodeURIComponent(gameId)}?name=${encodeURIComponent(name)}`;
  return (
    <div className="flex h-[calc(100dvh-8.5rem)] flex-col lg:h-[calc(100dvh-4.5rem)]">
      <div className="flex items-center gap-2 bg-[#0b1437] px-3 py-2 text-white">
        <Link href="/casino" className="flex items-center gap-1 rounded-full px-2 py-1 text-sm font-bold hover:bg-white/10">
          <ChevronLeft className="size-5" aria-hidden /> Casino
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-center text-[15px] font-bold">{name}</h1>
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${mode === 'demo' ? 'bg-white/15' : 'bg-go-600'}`}>{mode === 'demo' ? 'Demo' : 'Real money'}</span>
      </div>
      <div className="relative flex-1 bg-black">
        {needsLogin || state.needsLogin ? (
          <div className="grid size-full place-items-center p-6 text-center text-white">
            <div>
              <p className="text-xl font-black">Log in to play for real money</p>
              <p className="mt-1 text-white/70">Bets and wins use your BetProStar balance.</p>
              <Link href={`/login?next=${encodeURIComponent(here)}`} className="mt-5 inline-block rounded-full bg-go-600 px-8 py-3 font-bold">Log in</Link>
              <Link href={`${here}&mode=demo`} className="mt-3 block text-sm font-semibold text-white/80 underline">Try the demo instead</Link>
            </div>
          </div>
        ) : state.error ? (
          <div className="grid size-full place-items-center p-6 text-center text-white" role="alert">
            <div>
              <p className="text-xl font-black">This game could not be opened</p>
              <p className="mt-1 text-white/70">{state.error}</p>
              <Link href="/casino" className="mt-5 inline-block rounded-full bg-brand-600 px-8 py-3 font-bold">Back to the casino</Link>
            </div>
          </div>
        ) : state.url ? (
          <>
            <iframe src={state.url} title={name} className="size-full border-0" allow="autoplay; fullscreen; encrypted-media" allowFullScreen referrerPolicy="no-referrer" />
            <a href={state.url} target="_blank" rel="noopener noreferrer" className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/60 px-3 py-1.5 text-xs font-semibold text-white">
              <ExternalLink className="size-3.5" aria-hidden /> Open full screen
            </a>
          </>
        ) : (
          <div className="grid size-full place-items-center text-white" role="status">
            <span className="flex items-center gap-2"><Loader2 className="size-6 animate-spin" aria-hidden /> Loading {name}…</span>
          </div>
        )}
      </div>
    </div>
  );
}

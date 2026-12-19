'use client';

import { useEffect, useState } from 'react';
import { Plane } from 'lucide-react';
import { aviatorGameAction, type AviatorGame } from '@/app/casino/actions';

/** Asked once per page load and shared by every Aviator button. */
let pending: Promise<AviatorGame | null> | null = null;
export function useAviatorGame() {
  const [game, setGame] = useState<AviatorGame | null>(null);
  useEffect(() => {
    let live = true;
    pending ??= aviatorGameAction().catch(() => null);
    void pending.then((g) => live && setGame(g));
    return () => {
      live = false;
    };
  }, []);
  return game;
}

/**
 * The Aviator button picture: Spribe's own game picture from the casino catalogue (HZURA) once
 * the game is available, else a red plane tile.
 */
export function AviatorIcon({ className, planeClassName }: { className: string; planeClassName: string }) {
  const game = useAviatorGame();
  const [broken, setBroken] = useState(false);
  if (game?.image && !broken)
    return (
      <span className={`${className} overflow-hidden bg-black`} aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={game.image} alt="" data-testid="aviator-game-image" className="size-full object-cover" onError={() => setBroken(true)} />
      </span>
    );
  return (
    <span className={`${className} bg-red-600 text-white`} aria-hidden>
      <Plane className={`${planeClassName} -rotate-45`} />
    </span>
  );
}

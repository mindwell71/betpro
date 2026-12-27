'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Compass, Plane } from 'lucide-react';
import { featuredGameAction, type AviatorGame } from '@/app/casino/actions';

type Key = 'aviator' | 'navigator';

/** Asked once per page load and shared by every button of the same game. */
const pending: Partial<Record<Key, Promise<AviatorGame | null>>> = {};
export function useFeaturedGame(key: Key) {
  const [game, setGame] = useState<AviatorGame | null>(null);
  useEffect(() => {
    let live = true;
    pending[key] ??= featuredGameAction(key).catch(() => null);
    void pending[key]!.then((g) => live && setGame(g));
    return () => {
      live = false;
    };
  }, [key]);
  return game;
}

/**
 * A game button's picture: the game's own picture from the casino catalogue (HZURA) once the
 * game is available, else the coloured tile with its icon.
 */
export function GameIcon({ game: key, className, fallback }: { game: Key; className: string; fallback: { bg: string; icon: ReactNode } }) {
  const game = useFeaturedGame(key);
  const [broken, setBroken] = useState(false);
  if (game?.image && !broken)
    return (
      <span className={`${className} overflow-hidden bg-black`} aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={game.image} alt="" data-testid={`${key}-game-image`} className="size-full object-cover" onError={() => setBroken(true)} />
      </span>
    );
  return (
    <span className={`${className} ${fallback.bg} text-white`} aria-hidden>
      {fallback.icon}
    </span>
  );
}

/** The Aviator button picture: Aviator Studio's Aviator picture once available, else a red plane tile. */
export function AviatorIcon({ className, planeClassName }: { className: string; planeClassName: string }) {
  return <GameIcon game="aviator" className={className} fallback={{ bg: 'bg-red-600', icon: <Plane className={`${planeClassName} -rotate-45`} /> }} />;
}

/** The Navigator button picture: the Navigator game picture once available, else a cyan compass tile. */
export function NavigatorIcon({ className, iconClassName }: { className: string; iconClassName: string }) {
  return <GameIcon game="navigator" className={className} fallback={{ bg: 'bg-cyan-600', icon: <Compass className={iconClassName} /> }} />;
}

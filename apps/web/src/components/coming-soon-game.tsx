import type { ReactNode } from 'react';
import Link from 'next/link';
import { Play } from 'lucide-react';

/** A casino game that is ready to play (from the HZURA catalogue). */
export interface PlayableGame { id: string; name: string; image: string | null; demo: boolean; providerName?: string }

/**
 * Page for a game that opens once its game provider is connected: what it is, how it works,
 * and that it is launching soon. Nothing can be played or staked yet.
 */
export function ComingSoonGame({
  title,
  intro,
  icon,
  colour,
  steps,
  game,
}: {
  title: string;
  intro: string;
  icon: ReactNode;
  /** Tailwind gradient end and icon background, e.g. "to-emerald-900" / "bg-emerald-600". */
  colour: { gradient: string; badge: string };
  steps: { title: string; text: string }[];
  /** Once the game is in the casino catalogue: its picture and Play / demo buttons. */
  game?: PlayableGame | null;
}) {
  const href = (demo: boolean) => `/casino/play/${encodeURIComponent(game!.id)}?name=${encodeURIComponent(game!.name)}${demo ? '&mode=demo' : ''}`;
  return (
    <div className="space-y-3 px-4 pt-3 lg:px-0 lg:pt-0">
      <section className={`relative overflow-hidden rounded-3xl bg-gradient-to-br from-navy-900 via-navy-800 ${colour.gradient} p-6 text-white sm:p-10`} aria-labelledby="game-title">
        {game?.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={game.image} alt={game.providerName ? `${game.name} by ${game.providerName}` : game.name} className="h-24 w-auto rounded-2xl shadow-lg shadow-black/40" />
        ) : (
          <span className={`inline-grid size-14 place-items-center rounded-full ${colour.badge} shadow-lg shadow-black/30`}>{icon}</span>
        )}
        <h1 id="game-title" className="mt-4 text-3xl font-black italic tracking-wide">{title.toUpperCase()}</h1>
        <p className="mt-1 max-w-md text-white/80">{intro}</p>
        {game ? (
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href={href(false)} className={`inline-flex h-12 items-center gap-2 rounded-xl ${colour.badge} px-6 text-lg font-bold shadow-lg shadow-black/30 hover:brightness-110`}>
              <Play className="size-5" aria-hidden /> Play {game.name}
            </Link>
            {game.demo && (
              <Link href={href(true)} className="inline-flex h-12 items-center rounded-xl bg-white/10 px-5 font-semibold ring-1 ring-white/30 hover:bg-white/20">
                Try the demo
              </Link>
            )}
          </div>
        ) : (
          <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold ring-1 ring-white/20">
            <span className="size-2 animate-pulse rounded-full bg-amber-400" aria-hidden /> Launching soon on BetProStar
          </p>
        )}
      </section>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-line" aria-labelledby="game-how">
        <h2 id="game-how" className="font-bold">How it works</h2>
        <ol className="mt-2 space-y-2 text-sm text-muted">
          {steps.map((s, i) => (
            <li key={s.title}>
              <span className="font-semibold text-ink">
                {i + 1}. {s.title}.
              </span>{' '}
              {s.text}
            </li>
          ))}
        </ol>
        <p className="mt-3 text-sm">
          {game ? 'Also bet on' : 'Meanwhile, bet on'} <Link href="/live" className="font-semibold text-brand-600 underline">live matches</Link> or{' '}
          <Link href="/upcoming" className="font-semibold text-brand-600 underline">upcoming matches</Link>.
        </p>
      </section>
    </div>
  );
}

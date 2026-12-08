import type { ReactNode } from 'react';
import Link from 'next/link';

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
}: {
  title: string;
  intro: string;
  icon: ReactNode;
  /** Tailwind gradient end and icon background, e.g. "to-emerald-900" / "bg-emerald-600". */
  colour: { gradient: string; badge: string };
  steps: { title: string; text: string }[];
}) {
  return (
    <div className="space-y-3 px-4 pt-3 lg:px-0 lg:pt-0">
      <section className={`relative overflow-hidden rounded-3xl bg-gradient-to-br from-navy-900 via-navy-800 ${colour.gradient} p-6 text-white sm:p-10`} aria-labelledby="game-title">
        <span className={`inline-grid size-14 place-items-center rounded-full ${colour.badge} shadow-lg shadow-black/30`}>{icon}</span>
        <h1 id="game-title" className="mt-4 text-3xl font-black italic tracking-wide">{title.toUpperCase()}</h1>
        <p className="mt-1 max-w-md text-white/80">{intro}</p>
        <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold ring-1 ring-white/20">
          <span className="size-2 animate-pulse rounded-full bg-amber-400" aria-hidden /> Launching soon on BetProStar
        </p>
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
          Meanwhile, bet on <Link href="/live" className="font-semibold text-brand-600 underline">live matches</Link> or{' '}
          <Link href="/upcoming" className="font-semibold text-brand-600 underline">upcoming matches</Link>.
        </p>
      </section>
    </div>
  );
}

import Link from 'next/link';
import { Plane } from 'lucide-react';

export const metadata = {
  title: 'Aviator',
  description: 'Aviator crash game at BetProStar: place a stake, watch the multiplier climb and cash out before the plane flies away.',
  alternates: { canonical: '/aviator' },
  openGraph: { url: '/aviator', title: 'Aviator', description: 'Aviator crash game at BetProStar: cash out before the plane flies away.' },
};

export default function AviatorPage() {
  return (
    <div className="space-y-3 px-4 pt-3 lg:px-0 lg:pt-0">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-navy-900 via-navy-800 to-red-900 p-6 text-white sm:p-10" aria-labelledby="aviator-title">
        <svg viewBox="0 0 300 120" className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 w-full" preserveAspectRatio="none" aria-hidden>
          <path d="M0 118 C90 115 170 95 225 55 C255 33 280 15 300 6 V120 H0 Z" fill="#ef4444" fillOpacity="0.25" />
          <path d="M0 118 C90 115 170 95 225 55 C255 33 280 15 300 6" fill="none" stroke="#f87171" strokeWidth="2.5" />
        </svg>
        <div className="relative">
          <span className="inline-grid size-14 place-items-center rounded-full bg-red-600 shadow-lg shadow-red-900/40">
            <Plane className="size-8 -rotate-45" aria-hidden />
          </span>
          <h1 id="aviator-title" className="mt-4 text-3xl font-black italic tracking-wide">AVIATOR</h1>
          <p className="mt-1 max-w-md text-white/80">Place your stake, watch the multiplier climb as the plane takes off, and cash out before it flies away.</p>
          <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold ring-1 ring-white/20">
            <span className="size-2 animate-pulse rounded-full bg-amber-400" aria-hidden /> Launching soon on BetProStar
          </p>
        </div>
      </section>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-line" aria-labelledby="aviator-how">
        <h2 id="aviator-how" className="font-bold">How it works</h2>
        <ol className="mt-2 space-y-2 text-sm text-muted">
          <li><span className="font-semibold text-ink">1. Stake.</span> Choose how much to play before the round starts.</li>
          <li><span className="font-semibold text-ink">2. Watch it climb.</span> The multiplier rises from 1.00× while the plane flies.</li>
          <li><span className="font-semibold text-ink">3. Cash out in time.</span> Cash out before the plane leaves to win your stake × the multiplier.</li>
        </ol>
        <p className="mt-3 text-sm">
          Got Aviator free spins? They wait in{' '}
          <Link href="/bonuses" className="font-semibold text-brand-600 underline">My bonuses</Link> until the game opens.
        </p>
      </section>
    </div>
  );
}

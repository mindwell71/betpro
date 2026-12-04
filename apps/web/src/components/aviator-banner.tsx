import Link from 'next/link';
import { Plane } from 'lucide-react';

/**
 * Aviator as a compact card in the Top matches row, no taller than a match card, so it is always in
 * view on the home page: a red card with a plane climbing away.
 */
export function AviatorBanner() {
  return (
    <Link
      href="/aviator"
      aria-label="Aviator: open the crash game"
      className="group relative flex w-[78vw] max-w-[290px] shrink-0 snap-start flex-col justify-between overflow-hidden rounded-2xl bg-gradient-to-br from-red-700 via-red-600 to-rose-500 px-3 py-2.5 text-white shadow-md shadow-red-900/20 sm:w-[290px] lg:w-[340px] lg:max-w-none lg:px-4 lg:py-3.5 2xl:w-[360px]"
    >
      {/* Climbing flight path */}
      <svg viewBox="0 0 200 100" className="pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="none" aria-hidden>
        <path d="M0 100 C70 97 120 80 155 48 C172 32 186 18 200 8 V100 Z" fill="white" fillOpacity="0.14" />
        <path d="M0 98 C70 95 120 78 155 46 C172 30 186 16 200 6" fill="none" stroke="white" strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray="4 4" />
      </svg>
      <div className="relative flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider">Crash game</span>
          <span className="mt-1 block text-2xl font-black italic leading-none tracking-wide">AVIATOR</span>
        </div>
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#fff] text-[#dc2626] shadow-lg">
          <Plane className="size-6 -rotate-45 transition-transform group-hover:-translate-y-1 group-hover:translate-x-1" aria-hidden />
        </span>
      </div>
      <div className="relative mt-1.5 flex items-center justify-between gap-2">
        <span className="min-w-0 text-xs leading-tight text-white/90">Cash out before the plane flies off</span>
        <span className="shrink-0 rounded-full bg-[#fff] px-3 py-1 text-xs font-extrabold uppercase text-[#dc2626] shadow">Play now</span>
      </div>
    </Link>
  );
}

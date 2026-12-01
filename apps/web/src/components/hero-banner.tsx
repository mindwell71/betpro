import Link from 'next/link';
import { ChevronsRight } from 'lucide-react';

export function HeroBanner() {
  return (
    <section className="relative mx-4 mt-3 overflow-hidden rounded-2xl bg-gradient-to-br from-navy-900 via-brand-700 to-brand-500 px-4 py-3.5 text-white sm:p-6 lg:mx-0">
      <div className="absolute -right-10 -top-10 size-48 rounded-full bg-white/10 blur-2xl" aria-hidden />
      <div className="absolute -bottom-16 right-10 size-56 rounded-full bg-cyan-300/20 blur-3xl" aria-hidden />
      <div className="absolute right-3 top-1/2 hidden -translate-y-1/2 select-none text-6xl sm:block" aria-hidden>
        ⚽🏀
      </div>
      <p className="relative text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-200">Sports · Live · Casino</p>
      <h1 className="relative mt-1 max-w-md text-xl font-black italic leading-tight sm:text-3xl">
        BET ON THE GAMES YOU LOVE
      </h1>
      <p className="relative mt-1 hidden max-w-sm text-sm text-white/80 sm:block">
        Football, basketball, tennis and more — pre-match and live, all in one simple app.
      </p>
      <Link
        href="/register"
        className="relative mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-sm font-black italic text-brand-700 shadow-lg hover:bg-brand-50"
      >
        JOIN BETPROSTAR <ChevronsRight className="size-4" aria-hidden />
      </Link>
    </section>
  );
}

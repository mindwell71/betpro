import Link from 'next/link';
import { ChevronsRight } from 'lucide-react';

export function HeroBanner() {
  return (
    <section className="relative mx-4 mt-4 overflow-hidden rounded-3xl bg-gradient-to-br from-navy-900 via-brand-700 to-brand-500 p-5 text-white sm:p-7 lg:mx-0">
      <div className="absolute -right-10 -top-10 size-48 rounded-full bg-white/10 blur-2xl" aria-hidden />
      <div className="absolute -bottom-16 right-10 size-56 rounded-full bg-cyan-300/20 blur-3xl" aria-hidden />
      <div className="absolute right-3 top-1/2 hidden -translate-y-1/2 select-none text-7xl sm:block sm:text-8xl" aria-hidden>
        ⚽🏀
      </div>
      <p className="relative text-xs font-bold uppercase tracking-[0.2em] text-cyan-200">Sports · Live · Casino</p>
      <h1 className="relative mt-2 max-w-md text-3xl font-black italic leading-tight sm:text-4xl">
        BET ON THE GAMES <br className="hidden sm:block" />
        YOU LOVE
      </h1>
      <p className="relative mt-2 max-w-sm text-sm text-white/80">
        Football, basketball, tennis and more — pre-match and live, all in one simple app.
      </p>
      <Link
        href="/register"
        className="relative mt-4 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 font-black italic text-brand-700 shadow-lg hover:bg-brand-50"
      >
        JOIN BETPRO <ChevronsRight className="size-5" aria-hidden />
      </Link>
    </section>
  );
}

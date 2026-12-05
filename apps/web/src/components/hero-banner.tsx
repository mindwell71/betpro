'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ChevronsRight, Gift } from 'lucide-react';

export interface BannerPromotion {
  id: number;
  type: string;
  typeLabel: string;
  name: string;
  description: string | null;
  summary: string;
}

const SLIDE_MS = 5000;
const STYLES: Record<string, string> = {
  deposit: 'from-green-700 via-green-600 to-emerald-500',
  cashback: 'from-indigo-900 via-indigo-700 to-violet-500',
  big_friday: 'from-amber-700 via-orange-600 to-amber-400',
};

type Slide = { key: string; kicker: string; title: string; text: string; cta: string; href: string; gradient: string; promo: boolean; art?: string };

/** Each main page has its own look: Home (blue, with promotions), Live (red) and Upcoming (green). */
export type BannerPage = 'home' | 'live' | 'upcoming';
const LABEL: Record<BannerPage, string> = { home: 'Promotions', live: 'Live betting', upcoming: 'Pre-match betting' };

function pageSlide(page: Exclude<BannerPage, 'home'>, signedIn: boolean): Slide {
  return page === 'live'
    ? {
        key: 'live',
        kicker: 'In play · Live odds',
        title: 'BET WHILE THE MATCH IS ON',
        text: 'Odds move with every goal and card. Follow your live tickets and cash out from My bets.',
        cta: signedIn ? 'MY BETS' : 'JOIN BETPROSTAR',
        href: signedIn ? '/my-bets' : '/register',
        gradient: 'from-red-900 via-red-700 to-rose-500',
        promo: false,
        art: '📺⚡',
      }
    : {
        key: 'upcoming',
        kicker: 'Pre-match · Next 7 days',
        title: 'PLAN YOUR BETS EARLY',
        text: 'Every match for the week ahead, with prices for the next 48 hours ready first thing in the morning.',
        cta: signedIn ? 'TOP EVENTS' : 'JOIN BETPROSTAR',
        href: signedIn ? '/?tab=top' : '/register',
        gradient: 'from-emerald-900 via-green-700 to-teal-500',
        promo: false,
        art: '📅⚽',
      };
}

/**
 * Home banner: rotates through every active promotion (straight from the promotions admins
 * create), then the standard welcome banner. Pauses on hover/focus; no auto-play for players who
 * turn motion off; swipe on phones.
 */
export function HeroBanner({ promotions = [], signedIn = false, page = 'home' }: { promotions?: BannerPromotion[]; signedIn?: boolean; page?: BannerPage }) {
  const slides: Slide[] = page !== 'home' ? [pageSlide(page, signedIn)] : [
    ...promotions.map((p) => ({
      key: `promo-${p.id}`,
      kicker: p.typeLabel,
      title: p.name,
      text: p.description || p.summary,
      cta: 'See offer',
      href: '/promotions',
      gradient: STYLES[p.type] ?? 'from-navy-900 via-brand-700 to-brand-500',
      promo: true,
    })),
    {
      key: 'welcome',
      kicker: 'Sports · Live · Casino',
      title: 'BET ON THE GAMES YOU LOVE',
      text: 'Football, basketball, tennis and more — pre-match and live, all in one simple app.',
      cta: signedIn ? 'BET NOW' : 'JOIN BETPROSTAR',
      href: signedIn ? '/sports' : '/register',
      gradient: 'from-navy-900 via-brand-700 to-brand-500',
      promo: false,
    },
  ];
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchX = useRef<number | null>(null);
  const count = slides.length;
  const i = index % count;

  useEffect(() => {
    if (count < 2 || paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setIndex((n) => (n + 1) % count), SLIDE_MS);
    return () => clearInterval(t);
  }, [count, paused]);

  const s = slides[i]!;
  return (
    <section
      className={`relative mx-4 mt-2 overflow-hidden rounded-xl bg-gradient-to-br px-3.5 pb-3 pt-2 text-white transition-colors duration-500 sm:px-5 sm:py-3 lg:mx-0 ${s.gradient}`}
      aria-roledescription="carousel"
      aria-label={LABEL[page]}
      data-banner={page}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onTouchStart={(e) => (touchX.current = e.touches[0]?.clientX ?? null)}
      onTouchEnd={(e) => {
        const start = touchX.current;
        const end = e.changedTouches[0]?.clientX;
        touchX.current = null;
        if (start === null || end === undefined || Math.abs(end - start) < 40) return;
        setIndex((n) => (end < start ? n + 1 : n - 1 + count) % count);
      }}
    >
      <div className="absolute -right-10 -top-10 size-48 rounded-full bg-white/10 blur-2xl" aria-hidden />
      <div className="absolute -bottom-16 right-10 size-56 rounded-full bg-cyan-300/20 blur-3xl" aria-hidden />
      <div className="absolute right-40 top-1/2 hidden -translate-y-1/2 select-none text-4xl opacity-80 md:block" aria-hidden>
        {s.art ?? (s.promo ? '🎁' : '⚽🏀')}
      </div>
      {/* One compact row: words on the left, button on the right. */}
      <div key={s.key} className="banner-slide relative flex items-center gap-3" role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${count}`}>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-[0.18em] text-cyan-200 sm:text-[10px]">
            {s.promo && <Gift className="size-3" aria-hidden />} {s.kicker}
          </p>
          <h2 className="line-clamp-2 text-[15px] font-black italic leading-tight sm:truncate sm:text-xl">{s.title}</h2>
          {/* Phones: just the title, so the banner stays slim. */}
          <p className="hidden truncate text-sm text-white/85 sm:block">{s.text}</p>
        </div>
        <Link href={s.href} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#fff] px-2.5 py-1.5 text-xs font-black italic text-brand-700 shadow-lg hover:bg-brand-50 sm:px-3.5 sm:text-sm">
          {s.cta} <ChevronsRight className="size-3.5" aria-hidden />
        </Link>
      </div>
      {count > 1 && (
        <div className="absolute inset-x-0 bottom-0.5 flex justify-center gap-1" role="tablist" aria-label="Choose a banner">
          {slides.map((x, n) => (
            <button
              key={x.key}
              role="tab"
              aria-selected={n === i}
              aria-label={`Banner ${n + 1}: ${x.title}`}
              onClick={() => setIndex(n)}
              className={`h-1 rounded-full transition-all ${n === i ? 'w-4 bg-[#fff]' : 'w-1 bg-white/50 hover:bg-white/80'}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}

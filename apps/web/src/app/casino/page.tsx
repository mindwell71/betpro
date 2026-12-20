import Link from 'next/link';
import { Search } from 'lucide-react';
import { apiCall } from '@/lib/auth';
import { ProviderSelect } from './provider-select';

const DESCRIPTION = 'Play slots, live casino and crash games at BetProStar: hundreds of games from the top providers, with demo play and your BetProStar balance.';
export const metadata = { title: 'Casino: Slots, Live Casino & Crash Games', description: DESCRIPTION, alternates: { canonical: '/casino' }, openGraph: { url: '/casino', title: 'Casino', description: DESCRIPTION } };
export const dynamic = 'force-dynamic';

interface Game {
  id: string;
  name: string;
  providerId: string;
  providerName: string;
  category: string | null;
  image: string | null;
  demo: boolean;
  mobile: boolean;
  rtp: number | null;
}
interface GamePage {
  games: Game[];
  page: number;
  totalPages: number;
  total: number;
}
interface Status {
  available: boolean;
  realMoney: boolean;
  currency: string;
}

/**
 * Category tabs. "crash" and "fast" are our own collections (crash & flying games such as Aviator,
 * Navigator, Aviatrix and Spaceman; quick games such as Mines and Plinko); the rest are HZURA's
 * categories ("CASINO/SLOT").
 */
const CATEGORIES: { value: string; label: string; icon: string }[] = [
  { value: '', label: 'All games', icon: '⭐' },
  { value: 'crash', label: 'Crash & flying', icon: '✈️' },
  { value: 'fast', label: 'Fast games', icon: '⚡' },
  { value: 'CASINO/SLOT', label: 'Slots', icon: '🍒' },
  { value: 'CASINO/LIVE', label: 'Live casino', icon: '🎥' },
  { value: 'shows', label: 'Game shows', icon: '🎡' },
  { value: 'roulette', label: 'Roulette', icon: '🎯' },
  { value: 'blackjack', label: 'Blackjack', icon: '🃏' },
  { value: 'baccarat', label: 'Baccarat', icon: '🎴' },
  { value: 'poker', label: 'Poker & cards', icon: '♠️' },
  { value: 'CASINO/TABLE', label: 'Table games', icon: '🎲' },
  { value: 'jackpots', label: 'Jackpots', icon: '💰' },
  { value: 'megaways', label: 'Megaways', icon: '🔥' },
  { value: 'fishing', label: 'Fishing games', icon: '🐟' },
  { value: 'lottery', label: 'Bingo & lottery', icon: '🎱' },
];
/** Badge on a game's picture. */
const BADGES: Record<string, string> = { crash: 'Crash', fast: 'Fast' };
const COLLECTION_KEYS = ['crash', 'fast', 'shows', 'roulette', 'blackjack', 'baccarat', 'poker', 'jackpots', 'megaways', 'fishing', 'lottery'] as const;
type CollectionKey = (typeof COLLECTION_KEYS)[number];
const isCollection = (v: string): v is CollectionKey => (COLLECTION_KEYS as readonly string[]).includes(v);
/** How many games of each collection show at the top of "All games". */
const TOP_ROW = 12;

const categoryLabel = (c: string | null) => (c ? c.split('/').pop()!.toLowerCase().replace(/_/g, ' ') : '');
const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

export default async function CasinoPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const provider = (sp.provider ?? '').slice(0, 100);
  const category = (sp.category ?? '').slice(0, 60);
  const q = (sp.q ?? '').trim().slice(0, 60);
  const page = Math.max(1, Math.min(500, Number(sp.page) || 1));
  const query: Record<string, string> = Object.fromEntries(Object.entries({ provider, category, q }).filter(([, v]) => v));
  const params = new URLSearchParams({ ...(provider ? { provider } : {}), ...(category ? { category } : {}), ...(q ? { search: q } : {}), page: String(page) });

  const collection = isCollection(category) ? category : null;
  // "All games" with no search or provider: crash & flying games, then fast games, on top of everything else.
  const showTop = !collection && !category && !provider && !q && page === 1;
  const collectionCall = (key: CollectionKey) => apiCall<{ key: string; label: string; games: Game[] }>(`/casino/collections/${key}`);
  const [status, providers, games, crash, fast, banner, wins] = await Promise.all([
    apiCall<Status>('/casino/status'),
    apiCall<{ id: string; name: string; image: string | null }[]>('/casino/providers'),
    collection
      ? collectionCall(collection).then((c) => (c.ok ? { ok: true as const, data: { games: c.data.games, page: 1, totalPages: 1, total: c.data.games.length } } : c))
      : apiCall<GamePage>(`/casino/games?${params}`),
    showTop ? collectionCall('crash') : null,
    showTop ? collectionCall('fast') : null,
    apiCall<{ game: Game | null }>('/casino/featured/aviator'),
    apiCall<{ player: string; amountCents: number }[]>('/casino/recent-wins'),
  ]);
  const featured = banner.ok ? banner.data.game : null;
  const winners = wins.ok ? wins.data : [];
  const tops = (
    [
      ['crash', 'Crash & flying games', crash],
      ['fast', 'Fast games', fast],
    ] as const
  )
    .map(([key, title, c]) => ({ key, title, games: c?.ok ? c.data.games : [] }))
    .filter((t) => t.games.length > 0);
  const onTop = new Set(tops.flatMap((t) => t.games.slice(0, TOP_ROW).map((g) => g.id)));
  const available = status.ok && status.data.available;
  const realMoney = status.ok && status.data.realMoney;
  const link = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ ...query, ...extra });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    return `/casino${p.size ? `?${p}` : ''}`;
  };

  if (!available)
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <p className="text-5xl" aria-hidden>
          🎰
        </p>
        <h1 className="mt-3 text-2xl font-black">Casino is coming soon</h1>
        <p className="mt-2 text-muted">Slots, live tables and crash games are on the way.</p>
        <Link href="/" className="mt-6 inline-block rounded-full bg-brand-600 px-6 py-3 font-bold text-white">
          Back to sports
        </Link>
      </div>
    );

  return (
    <div className="bg-[#0a1640] text-white">
      <div className="mx-auto max-w-6xl pb-8">
        {/* Banner: the featured game (Aviator), in BetProStar blue. */}
        <section className="relative overflow-hidden bg-gradient-to-r from-[#0a1640] via-[#1550e0] to-[#2f6bff] lg:mx-6 lg:mt-4 lg:rounded-2xl" aria-label="Featured game">
          <div className="relative z-10 max-w-[60%] px-4 py-6 lg:px-8 lg:py-10">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/80">BetProStar Casino</p>
            <p className="mt-1 text-3xl font-black italic leading-none tracking-tight drop-shadow lg:text-5xl">{featured ? featured.name.toUpperCase() : 'CRASH GAMES'}</p>
            <p className="mt-2 text-base font-bold text-[#bcd2ff] lg:text-xl">{featured ? 'Fly high and cash out in time' : 'Aviator, Navigator, Spaceman and more'}</p>
            <Link href={featured ? '/aviator' : link({ category: 'crash', page: '' })} className="mt-4 inline-block rounded-xl bg-[#15803d] px-6 py-2.5 text-base font-black text-white shadow-lg">
              Play Now
            </Link>
          </div>
          {featured?.image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={featured.image} alt="" className="absolute inset-y-0 right-0 h-full w-[45%] object-cover [mask-image:linear-gradient(to_right,transparent,black_35%)]" />
          )}
          <p className="absolute bottom-2 right-3 z-10 text-[11px] font-semibold text-white/80">betprostar.com | 18+</p>
        </section>

        {/* Real wins of the last 24 hours (masked numbers); hidden when nobody has won. */}
        {winners.length > 0 && (
          <div className="overflow-hidden border-y border-white/10 bg-[#0d1d55] py-2.5" aria-label="Recent winners">
            <div className="casino-marquee flex w-max gap-10 whitespace-nowrap text-[15px] font-semibold text-[#4ade80]">
              {[...winners, ...winners].map((w, i) => (
                <span key={i} aria-hidden={i >= winners.length || undefined}>
                  {w.player} WON {(w.amountCents / 100).toFixed(2)} USD
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Category tiles: icon over the name; the open one is underlined. */}
        <nav aria-label="Game categories" className="no-scrollbar flex gap-1.5 overflow-x-auto px-2 pt-2 lg:px-6">
          {CATEGORIES.map((c) => {
            const on = category === c.value;
            return (
              <Link
                key={c.label}
                href={link({ category: c.value, page: '' })}
                aria-current={on ? 'page' : undefined}
                className={`relative flex min-w-[5.5rem] shrink-0 flex-col items-center gap-1 rounded-t-xl px-3 pb-3 pt-2.5 text-[13px] font-bold ${on ? 'bg-[#1550e0] text-white' : 'bg-[#13245e] text-white/85'}`}
              >
                <span className="text-2xl leading-none" aria-hidden>
                  {c.icon}
                </span>
                <span className="whitespace-nowrap">{c.label}</span>
                {on && <span className="absolute inset-x-0 bottom-0 h-1 rounded-full bg-[#22c55e]" aria-hidden />}
              </Link>
            );
          })}
        </nav>
        <div className="h-1 bg-[#1550e0]" aria-hidden />

        <div className="px-2 lg:px-6">
          <div className="mt-3 flex items-end justify-between gap-3">
            <h1 className="text-xl font-black">Casino</h1>
            <p className="text-xs text-white/75">{realMoney ? 'Play with your balance or try the demo' : 'Demo play · real money opens soon'}</p>
          </div>
          <form action="/casino" className="mt-2 grid gap-2 sm:grid-cols-[1fr_16rem]">
            {provider && <input type="hidden" name="provider" value={provider} />}
            {category && <input type="hidden" name="category" value={category} />}
            <label className="relative block">
              <span className="sr-only">Search games</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[#1550e0]" aria-hidden />
              <input name="q" defaultValue={q} placeholder="Search games" className="h-11 w-full rounded-xl bg-white pl-10 pr-3 text-[15px] text-[#0a1640] placeholder:text-[#5b6b94]" />
            </label>
            <ProviderSelect providers={providers.ok ? providers.data.map((p) => ({ id: p.id, name: p.name })) : []} value={provider} query={query} />
          </form>

          {!games.ok ? (
            <p className="mt-6 rounded-2xl bg-[#13245e] p-6 text-center text-white/85" role="alert">
              The games could not be loaded right now. Please try again in a moment.
            </p>
          ) : games.data.games.length === 0 ? (
            <p className="mt-6 rounded-2xl bg-[#13245e] p-6 text-center text-white/85">No games found. Try another search or provider.</p>
          ) : (
            <>
              {tops.map((t) => (
                <section key={t.key} className="mt-5" aria-labelledby={`top-${t.key}`}>
                  <div className="flex items-end justify-between gap-3">
                    <h2 id={`top-${t.key}`} className="text-lg font-black">
                      {t.key === 'crash' ? '✈️ ' : '⚡ '}
                      {t.title}
                    </h2>
                    {t.games.length > TOP_ROW && (
                      <Link href={link({ category: t.key, page: '' })} className="text-sm font-bold text-[#4ade80]">
                        See all {t.games.length}
                      </Link>
                    )}
                  </div>
                  <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6" aria-label={t.title}>
                    {t.games.slice(0, TOP_ROW).map((g) => (
                      <GameCard key={g.id} g={g} realMoney={realMoney} badge={BADGES[t.key]} />
                    ))}
                  </ul>
                </section>
              ))}
              {tops.length > 0 && <h2 className="mt-6 text-lg font-black">All games</h2>}
              <p className="mt-3 text-sm text-white/75">{games.data.total.toLocaleString('en-US')} games</p>
              <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6" aria-label="Casino games">
                {games.data.games
                  .filter((g) => !onTop.has(g.id))
                  .map((g) => (
                    <GameCard key={g.id} g={g} realMoney={realMoney} badge={collection ? BADGES[collection] : undefined} />
                  ))}
              </ul>
              {games.data.totalPages > 1 && (
                <nav aria-label="Pages" className="mt-6 flex items-center justify-center gap-3">
                  {page > 1 && (
                    <Link href={link({ page: String(page - 1) })} className="rounded-full bg-[#1550e0] px-5 py-2.5 font-bold text-white">
                      Previous
                    </Link>
                  )}
                  <span className="text-sm text-white/75">
                    Page {page} of {games.data.totalPages}
                  </span>
                  {page < games.data.totalPages && (
                    <Link href={link({ page: String(page + 1) })} className="rounded-full bg-[#1550e0] px-5 py-2.5 font-bold text-white">
                      Next
                    </Link>
                  )}
                </nav>
              )}
            </>
          )}
          <p className="mt-8 text-center text-xs text-white/70">18+ · Casino games are games of chance. Play responsibly.</p>
        </div>
      </div>
    </div>
  );
}

/** A game: its picture (tap to play), a badge, and the name underneath. */
function GameCard({ g, realMoney, badge }: { g: Game; realMoney: boolean; badge?: string }) {
  const href = (mode: 'real' | 'demo') => `/casino/play/${encodeURIComponent(g.id)}?${mode === 'demo' ? 'mode=demo&' : ''}name=${encodeURIComponent(g.name)}`;
  const main = realMoney ? 'real' : g.demo ? 'demo' : null;
  const picture = g.image ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={g.image} alt="" loading="lazy" className="size-full object-cover" />
  ) : (
    <span className="grid size-full place-items-center text-2xl font-black text-white/90" aria-hidden>
      {initials(g.name)}
    </span>
  );
  const label = badge ?? (/live/i.test(g.category ?? '') ? 'Live' : null);
  return (
    <li className="overflow-hidden rounded-xl bg-[#13245e]" data-testid="casino-game">
      <div className="relative aspect-[4/3] bg-gradient-to-br from-[#1550e0] to-[#0a1640]">
        {main ? (
          <Link href={href(main)} aria-label={`${main === 'real' ? 'Play' : 'Demo'} ${g.name}`} className="block size-full">
            {picture}
          </Link>
        ) : (
          picture
        )}
        {label && <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-md bg-[#15803d] px-1.5 py-0.5 text-[11px] font-black uppercase text-white">{label}</span>}
        {realMoney && g.demo && (
          <Link href={href('demo')} aria-label={`Demo ${g.name}`} className="absolute right-1.5 top-1.5 rounded-md bg-white/95 px-1.5 py-0.5 text-[11px] font-black text-[#1550e0]">
            Demo
          </Link>
        )}
        {!main && <span className="absolute inset-x-0 bottom-0 bg-black/60 py-1 text-center text-[11px] font-bold text-white">Coming soon</span>}
      </div>
      <div className="px-2 py-1.5">
        <p className="truncate text-[14px] font-semibold" title={g.name}>
          {g.name}
        </p>
        <p className="truncate text-[11px] text-white/70">
          {g.providerName}
          {g.category ? ` · ${categoryLabel(g.category)}` : ''}
        </p>
      </div>
    </li>
  );
}

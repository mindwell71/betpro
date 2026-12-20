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
const CATEGORIES: { value: string; label: string }[] = [
  { value: '', label: 'All games' },
  { value: 'crash', label: 'Crash & flying' },
  { value: 'fast', label: 'Fast games' },
  { value: 'CASINO/SLOT', label: 'Slots' },
  { value: 'CASINO/LIVE', label: 'Live casino' },
  { value: 'shows', label: 'Game shows' },
  { value: 'roulette', label: 'Roulette' },
  { value: 'blackjack', label: 'Blackjack' },
  { value: 'baccarat', label: 'Baccarat' },
  { value: 'poker', label: 'Poker & cards' },
  { value: 'CASINO/TABLE', label: 'Table games' },
  { value: 'jackpots', label: 'Jackpots' },
  { value: 'megaways', label: 'Megaways' },
  { value: 'fishing', label: 'Fishing games' },
  { value: 'lottery', label: 'Bingo & lottery' },
];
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
  const [status, providers, games, crash, fast] = await Promise.all([
    apiCall<Status>('/casino/status'),
    apiCall<{ id: string; name: string; image: string | null }[]>('/casino/providers'),
    collection
      ? collectionCall(collection).then((c) => (c.ok ? { ok: true as const, data: { games: c.data.games, page: 1, totalPages: 1, total: c.data.games.length } } : c))
      : apiCall<GamePage>(`/casino/games?${params}`),
    showTop ? collectionCall('crash') : null,
    showTop ? collectionCall('fast') : null,
  ]);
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
    <div className="mx-auto max-w-6xl px-3 pb-8 pt-4 lg:px-6">
      <div className="rounded-2xl bg-gradient-to-br from-[#0b1437] via-[#1d2f7a] to-[#6d28d9] p-5 text-white">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">Slots · Live casino · Crash</p>
        <h1 className="mt-1 text-2xl font-black lg:text-3xl">Casino</h1>
        <p className="mt-1 text-sm text-white/80">{realMoney ? 'Play with your BetProStar balance, or try any game with demo money first.' : 'Try the games with demo money. Real-money play opens soon.'}</p>
      </div>

      <form action="/casino" className="mt-4 grid gap-2 sm:grid-cols-[1fr_16rem]">
        {provider && <input type="hidden" name="provider" value={provider} />}
        {category && <input type="hidden" name="category" value={category} />}
        <label className="relative block">
          <span className="sr-only">Search games</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <input name="q" defaultValue={q} placeholder="Search games" className="h-12 w-full rounded-xl bg-white pl-10 pr-3 text-[15px] ring-1 ring-black/10 dark:bg-white/[0.06] dark:ring-white/10" />
        </label>
        <ProviderSelect providers={providers.ok ? providers.data.map((p) => ({ id: p.id, name: p.name })) : []} value={provider} query={query} />
      </form>

      <nav aria-label="Game categories" className="no-scrollbar -mx-3 mt-3 flex gap-2 overflow-x-auto px-3">
        {CATEGORIES.map((c) => (
          <Link
            key={c.label}
            href={link({ category: c.value, page: '' })}
            aria-current={category === c.value ? 'page' : undefined}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-bold ${category === c.value ? 'bg-brand-600 text-white' : 'bg-white text-ink ring-1 ring-black/10 dark:bg-white/[0.06] dark:ring-white/10'}`}
          >
            {c.label}
          </Link>
        ))}
      </nav>

      {!games.ok ? (
        <p className="mt-8 rounded-2xl bg-white p-6 text-center text-muted ring-1 ring-black/5 dark:bg-white/[0.04]" role="alert">
          The games could not be loaded right now. Please try again in a moment.
        </p>
      ) : games.data.games.length === 0 ? (
        <p className="mt-8 rounded-2xl bg-white p-6 text-center text-muted ring-1 ring-black/5 dark:bg-white/[0.04]">No games found. Try another search or provider.</p>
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
                  <Link href={link({ category: t.key, page: '' })} className="text-sm font-bold text-brand-600">
                    See all {t.games.length}
                  </Link>
                )}
              </div>
              <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" aria-label={t.title}>
                {t.games.slice(0, TOP_ROW).map((g) => (
                  <GameCard key={g.id} g={g} realMoney={realMoney} />
                ))}
              </ul>
            </section>
          ))}
          {tops.length > 0 && <h2 className="mt-6 text-lg font-black">All games</h2>}
          <p className="mt-4 text-sm text-muted">{games.data.total.toLocaleString('en-US')} games</p>
          <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" aria-label="Casino games">
            {games.data.games
              .filter((g) => !onTop.has(g.id))
              .map((g) => (
                <GameCard key={g.id} g={g} realMoney={realMoney} />
              ))}
          </ul>
          {games.data.totalPages > 1 && (
            <nav aria-label="Pages" className="mt-6 flex items-center justify-center gap-3">
              {page > 1 && (
                <Link href={link({ page: String(page - 1) })} className="rounded-full bg-white px-5 py-2.5 font-bold ring-1 ring-black/10 dark:bg-white/[0.06]">
                  Previous
                </Link>
              )}
              <span className="text-sm text-muted">
                Page {page} of {games.data.totalPages}
              </span>
              {page < games.data.totalPages && (
                <Link href={link({ page: String(page + 1) })} className="rounded-full bg-white px-5 py-2.5 font-bold ring-1 ring-black/10 dark:bg-white/[0.06]">
                  Next
                </Link>
              )}
            </nav>
          )}
        </>
      )}
      <p className="mt-8 text-center text-xs text-muted">18+ · Casino games are games of chance. Play responsibly.</p>
    </div>
  );
}

function GameCard({ g, realMoney }: { g: Game; realMoney: boolean }) {
  return (
    <li className="overflow-hidden rounded-2xl bg-white ring-1 ring-black/5 dark:bg-white/[0.04] dark:ring-white/10" data-testid="casino-game">
      <div className="relative aspect-[4/3] bg-gradient-to-br from-[#1d2f7a] to-[#6d28d9]">
        {g.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={g.image} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <span className="grid size-full place-items-center text-3xl font-black text-white/90" aria-hidden>
            {initials(g.name)}
          </span>
        )}
      </div>
      <div className="p-2.5">
        <p className="truncate text-[15px] font-bold" title={g.name}>
          {g.name}
        </p>
        <p className="truncate text-xs text-muted">
          {g.providerName}
          {g.category ? ` · ${categoryLabel(g.category)}` : ''}
        </p>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          {realMoney && (
            <Link
              href={`/casino/play/${encodeURIComponent(g.id)}?name=${encodeURIComponent(g.name)}`}
              className={`rounded-lg bg-go-600 py-2 text-center text-sm font-bold text-white ${g.demo ? '' : 'col-span-2'}`}
              aria-label={`Play ${g.name}`}
            >
              Play
            </Link>
          )}
          {g.demo && (
            <Link
              href={`/casino/play/${encodeURIComponent(g.id)}?mode=demo&name=${encodeURIComponent(g.name)}`}
              className={`rounded-lg bg-brand-50 py-2 text-center text-sm font-bold text-brand-700 dark:bg-white/[0.08] dark:text-white ${realMoney ? '' : 'col-span-2'}`}
              aria-label={`Demo ${g.name}`}
            >
              Demo
            </Link>
          )}
          {!realMoney && !g.demo && <span className="col-span-2 rounded-lg bg-surface py-2 text-center text-xs font-semibold text-muted">Coming soon</span>}
        </div>
      </div>
    </li>
  );
}

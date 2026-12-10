'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MonitorPlay, Radio, Trophy, Zap } from 'lucide-react';
import { ZoomSlip } from './bet-slip';
import { MarketsSheet } from './markets-sheet';
import { MatchViewer } from './match-viewer';
import { atHalfTime, clockMinute, countdown, MatchRow, TeamBadge, usd, useNow } from './parts';
import type { SlipLeg, ZoomBetView, ZoomLeagueView, ZoomOverview, ZoomProduct, ZoomRoundView } from './types';

/** How each product looks: Zoom Football (green, lightning) and Virtual Soccer (violet, screen). */
const LOOK: Record<ZoomProduct, { title: string; tagline: string; hero: string; badge: string; slip: string; path: string }> = {
  zoom: { title: 'ZOOM FOOTBALL', tagline: 'Five virtual leagues, 30-minute matches (two 15-minute halves), one after another 24/7.', hero: 'from-emerald-700 via-green-800 to-navy-900', badge: 'bg-amber-400 text-navy-900', slip: 'Zoom slip', path: '/zoom-football' },
  virtual: { title: 'VIRTUAL SOCCER', tagline: 'The same teams in their own leagues: 1.5-minute halves, a new round every few minutes, 24/7.', hero: 'from-violet-700 via-indigo-800 to-navy-900', badge: 'bg-cyan-300 text-navy-900', slip: 'Virtual slip', path: '/virtual' },
};

type Tab = 'matches' | 'table' | 'results' | 'bets';
const TABS: { id: Tab; label: string }[] = [
  { id: 'matches', label: 'Matches' },
  { id: 'table', label: 'Standings' },
  { id: 'results', label: 'Results' },
  { id: 'bets', label: 'My bets' },
];

function RoundCard({ r, now, slip, toggle, onMore, onWatch }: { r: ZoomRoundView; now: number; slip: SlipLeg[]; toggle: (l: SlipLeg) => void; onMore?: (id: number) => void; onWatch?: (id: number) => void }) {
  const minute = clockMinute(r, now);
  const live = r.status === 'live';
  return (
    <section aria-label={`${r.league.name} round ${r.round}`} className="overflow-hidden rounded-2xl bg-white ring-1 ring-line">
      <header className={`flex items-center gap-2 px-3 py-2 ${live ? 'bg-gradient-to-r from-red-600 to-red-500 text-white' : 'bg-surface'}`}>
        <span className="min-w-0 flex-1 truncate text-sm font-bold">
          {r.league.name} <span className={live ? 'text-white/80' : 'text-muted'}>· Round {r.round}</span>
        </span>
        {live ? (
          <span className="flex items-center gap-1.5 text-xs font-black tabular-nums" data-testid={`clock-${r.id}`}>
            <span className="size-2 animate-pulse rounded-full bg-white" aria-hidden /> {atHalfTime(r, now) ? 'HALF TIME' : <>LIVE {minute}&apos;</>}
          </span>
        ) : r.status === 'upcoming' ? (
          <span className="text-xs font-semibold tabular-nums text-muted">{r.bettingOpen ? `Kick-off in ${countdown(r.kickoffAt, now)}` : 'Betting closed'}</span>
        ) : (
          <span className="text-xs font-semibold text-muted">Full time</span>
        )}
      </header>
      {live && (
        <div className="h-1 bg-red-100" aria-hidden>
          <div className="h-full bg-red-600 transition-[width] duration-1000" style={{ width: `${(minute / 90) * 100}%` }} />
        </div>
      )}
      <ul className="divide-y divide-line">
        {r.matches.map((m) => (
          <MatchRow key={m.id} m={m} round={r} now={now} slip={slip} toggle={toggle} onMore={onMore ? () => onMore(m.id) : undefined} onWatch={onWatch ? () => onWatch(m.id) : undefined} />
        ))}
      </ul>
    </section>
  );
}

function Standings({ data }: { data: ZoomLeagueView | null }) {
  if (!data) return <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">Loading the table…</p>;
  return (
    <section aria-label={`${data.league.name} standings`} className="overflow-hidden rounded-2xl bg-white ring-1 ring-line">
      <h2 className="flex items-center gap-2 border-b border-line px-4 py-3 font-bold">
        <Trophy className="size-4 text-amber-500" aria-hidden /> {data.league.name} <span className="text-sm font-normal text-muted">Season {data.season}</span>
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <thead className="bg-surface text-xs uppercase text-muted">
            <tr>
              <th className="px-2 py-2 text-left">#</th>
              <th className="px-2 py-2 text-left">Team</th>
              <th className="px-1.5 py-2" title="Played">P</th>
              <th className="px-1.5 py-2" title="Won">W</th>
              <th className="px-1.5 py-2" title="Drawn">D</th>
              <th className="px-1.5 py-2" title="Lost">L</th>
              <th className="px-1.5 py-2" title="Goals for">GF</th>
              <th className="px-1.5 py-2" title="Goals against">GA</th>
              <th className="px-1.5 py-2" title="Goal difference">GD</th>
              <th className="px-2 py-2" title="Points">Pts</th>
              <th className="hidden px-2 py-2 sm:table-cell">Form</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {data.table.map((t) => (
              <tr key={t.team.id} className={t.position <= 4 ? 'bg-go-50/50' : t.position >= 18 ? 'bg-red-50/50' : ''}>
                <td className="px-2 py-1.5 font-bold">{t.position}</td>
                <td className="px-2 py-1.5">
                  <span className="flex items-center gap-2">
                    <TeamBadge team={t.team} />
                    <span className="truncate font-semibold">{t.team.name}</span>
                  </span>
                </td>
                <td className="px-1.5 text-center">{t.played}</td>
                <td className="px-1.5 text-center">{t.won}</td>
                <td className="px-1.5 text-center">{t.drawn}</td>
                <td className="px-1.5 text-center">{t.lost}</td>
                <td className="px-1.5 text-center">{t.goalsFor}</td>
                <td className="px-1.5 text-center">{t.goalsAgainst}</td>
                <td className="px-1.5 text-center">{t.goalDifference > 0 ? `+${t.goalDifference}` : t.goalDifference}</td>
                <td className="px-2 text-center font-black">{t.points}</td>
                <td className="hidden px-2 sm:table-cell">
                  <span className="flex gap-0.5">
                    {t.form.map((f, i) => (
                      <span key={i} className={`grid size-4 place-items-center rounded text-[9px] font-bold text-white ${f === 'W' ? 'bg-green-600' : f === 'D' ? 'bg-gray-400' : 'bg-red-500'}`}>{f}</span>
                    ))}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-4 py-2 text-[11px] text-muted">Updated after every match. Top four in green, bottom three in red.</p>
    </section>
  );
}

function MyBets({ bets, signedIn, loginPath = '/zoom-football', name = 'Zoom Football' }: { bets: ZoomBetView[] | null; signedIn: boolean; loginPath?: string; name?: string }) {
  if (!signedIn)
    return (
      <p className="rounded-2xl bg-white p-6 text-center text-sm ring-1 ring-line">
        <Link href={`/login?next=${loginPath}`} className="font-bold text-brand-600 underline">Log in</Link> to see your {name} bets.
      </p>
    );
  if (!bets) return <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">Loading your bets…</p>;
  if (bets.length === 0) return <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">No {name} bets yet. Pick odds on the next round to start.</p>;
  return (
    <ul className="space-y-2" aria-label={`My ${name.split(' ')[0]} bets`}>
      {bets.map((b) => (
        <li key={b.id} className="rounded-2xl bg-white p-3 ring-1 ring-line">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold">Bet #{b.id}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${b.status === 'won' ? 'bg-green-100 text-green-800' : b.status === 'lost' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
              {b.status === 'won' ? `Won ${usd(b.payoutCents ?? 0)}` : b.status === 'lost' ? 'Lost' : 'Open'}
            </span>
          </div>
          <ul className="mt-1.5 space-y-1 text-xs">
            {b.legs.map((l) => (
              <li key={l.matchId} className="flex items-start gap-2">
                <span aria-hidden>{l.won === true ? '✅' : l.won === false ? '❌' : '⏳'}</span>
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{l.home} v {l.away}</span>
                  {l.score && <span className="font-bold"> {l.score}</span>}
                  <span className="block text-muted">{l.market}: {l.pick} @ {l.odds.toFixed(2)}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-muted">
            Stake {usd(b.stakeCents)} · odds {b.totalOdds.toFixed(2)} · possible win {usd(b.potentialPayoutCents)}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** The Zoom Football app: polls the server every few seconds; clocks tick every second. */
export function ZoomApp({ initial, signedIn, product = 'zoom' }: { initial: ZoomOverview | null; signedIn: boolean; product?: ZoomProduct }) {
  const look = LOOK[product];
  const name = product === 'virtual' ? 'Virtual Soccer' : 'Zoom Football';
  const [data, setData] = useState<ZoomOverview | null>(initial);
  const [offset, setOffset] = useState(() => (initial ? Date.parse(initial.serverTime) - Date.now() : 0));
  const [tab, setTab] = useState<Tab>('matches');
  const [league, setLeague] = useState<string>('all');
  const [table, setTable] = useState<ZoomLeagueView | null>(null);
  const [bets, setBets] = useState<ZoomBetView[] | null>(null);
  const [slip, setSlip] = useState<SlipLeg[]>([]);
  const [markets, setMarkets] = useState<number | null>(null);
  const [watching, setWatching] = useState<number | null>(null);
  const now = useNow(offset);

  const load = useCallback(async () => {
    const r = await fetch(`/zoom-football/feed?view=overview&product=${product}`, { cache: 'no-store' }).catch(() => null);
    if (!r?.ok) return;
    const d = (await r.json()) as ZoomOverview;
    setData(d);
    setOffset(Date.parse(d.serverTime) - Date.now());
  }, [product]);
  useEffect(() => {
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  const tableSlug = league === 'all' ? data?.leagues[0]?.slug : league;
  useEffect(() => {
    if (tab !== 'table' || !tableSlug) return;
    let live = true;
    const get = () =>
      fetch(`/zoom-football/feed?view=league&slug=${tableSlug}&product=${product}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => live && d && setTable(d));
    void get();
    const t = setInterval(get, 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [tab, tableSlug, product]);

  const loadBets = useCallback(() => {
    if (!signedIn) return;
    void fetch(`/zoom-football/feed?view=bets&product=${product}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setBets(d.data));
  }, [signedIn, product]);
  useEffect(() => {
    if (tab !== 'bets') return;
    loadBets();
    const t = setInterval(loadBets, 5000);
    return () => clearInterval(t);
  }, [tab, loadBets]);

  const toggle = useCallback((leg: SlipLeg) => {
    setSlip((s) => {
      const same = s.find((l) => l.matchId === leg.matchId);
      if (same && same.market === leg.market && same.pick === leg.pick) return s.filter((l) => l.matchId !== leg.matchId);
      // One pick per match: a new pick on the same match replaces the old one.
      return [...s.filter((l) => l.matchId !== leg.matchId), leg].slice(-10);
    });
  }, []);

  const pick = (rounds: ZoomRoundView[]) => (league === 'all' ? rounds : rounds.filter((r) => r.league.slug === league));
  const live = useMemo(() => pick(data?.live ?? []), [data, league]); // eslint-disable-line react-hooks/exhaustive-deps
  const upcoming = useMemo(() => pick(data?.upcoming ?? []), [data, league]); // eslint-disable-line react-hooks/exhaustive-deps
  const results = useMemo(() => pick(data?.results ?? []), [data, league]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-3 px-3 pb-36 pt-3 lg:px-0 lg:pb-8 lg:pt-0">
      <section className={`relative overflow-hidden rounded-3xl bg-gradient-to-br ${look.hero} p-4 text-white sm:p-6`}>
        <div className="pointer-events-none absolute inset-0 opacity-15" aria-hidden style={{ backgroundImage: 'repeating-linear-gradient(90deg, transparent 0 38px, rgba(255,255,255,.5) 38px 40px)' }} />
        <div className="relative flex items-center gap-3">
          <span className={`grid size-12 place-items-center rounded-2xl ${look.badge} shadow-lg shadow-black/30`}>
            {product === 'virtual' ? <MonitorPlay className="size-7" aria-hidden /> : <Zap className="size-7" aria-hidden />}
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-black italic tracking-wide sm:text-3xl">{look.title}</h1>
            <p className="text-sm text-white/80">{look.tagline}</p>
          </div>
        </div>
        <p className="relative mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 font-semibold ring-1 ring-white/25">
            <Radio className="size-3.5 text-red-300" aria-hidden /> {data?.live.length ? `${data.live.length * 10} matches live now` : 'Next round starting soon'}
          </span>
          <span className="rounded-full bg-white/10 px-2.5 py-1 ring-1 ring-white/20">Results fixed before betting opens and checkable after full time</span>
        </p>
      </section>

      <nav aria-label="Leagues" className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3 lg:mx-0 lg:px-0">
        {[{ slug: 'all', name: 'All leagues' }, ...(data?.leagues ?? [])].map((l) => (
          <button
            key={l.slug}
            type="button"
            onClick={() => setLeague(l.slug)}
            aria-pressed={league === l.slug}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold ring-1 transition ${league === l.slug ? 'bg-navy-900 text-white ring-navy-900' : 'bg-white text-ink ring-line hover:bg-surface'}`}
          >
            {l.name.replace(/^(English|Spanish|Italian|German|French) /, '')}
          </button>
        ))}
      </nav>

      <div role="tablist" aria-label={name} className="grid grid-cols-4 gap-1 rounded-2xl bg-white p-1 ring-1 ring-line">
        {TABS.map((t) => (
          <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`rounded-xl py-2 text-sm font-bold transition ${tab === t.id ? 'bg-go-600 text-white' : 'text-muted hover:bg-surface'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {!data ? (
        <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">{name} is starting. The first round appears in a moment.</p>
      ) : tab === 'matches' ? (
        <>
          {live.length > 0 && (
            <div className="space-y-2">
              <h2 className="flex items-center gap-2 px-1 font-bold">
                <span className="size-2 animate-pulse rounded-full bg-red-600" aria-hidden /> Live now
              </h2>
              {live.map((r) => (
                <RoundCard key={r.id} r={r} now={now} slip={slip} toggle={toggle} onWatch={setWatching} />
              ))}
            </div>
          )}
          <div className="space-y-2">
            <h2 className="px-1 font-bold">Next rounds</h2>
            {upcoming.length === 0 ? (
              <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">The next round is being scheduled.</p>
            ) : (
              upcoming.slice(0, league === 'all' ? 3 : 2).map((r) => <RoundCard key={r.id} r={r} now={now} slip={slip} toggle={toggle} onMore={setMarkets} onWatch={setWatching} />)
            )}
          </div>
        </>
      ) : tab === 'table' ? (
        <>
          {league === 'all' && <p className="px-1 text-xs text-muted">Choose a league above to see its table.</p>}
          <Standings data={table && table.league.slug === tableSlug ? table : null} />
        </>
      ) : tab === 'results' ? (
        results.length === 0 ? (
          <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">No results yet.</p>
        ) : (
          <div className="space-y-2">
            {results.map((r) => (
              <RoundCard key={r.id} r={r} now={now} slip={slip} toggle={toggle} />
            ))}
          </div>
        )
      ) : (
        <MyBets bets={bets} signedIn={signedIn} loginPath={look.path} name={name} />
      )}

      {watching !== null && <MatchViewer matchId={watching} product={product} onClose={() => setWatching(null)} />}
      {markets !== null && <MarketsSheet matchId={markets} onClose={() => setMarkets(null)} slip={slip} toggle={toggle} now={now} product={product} />}
      <ZoomSlip product={product} title={look.slip} loginPath={look.path} legs={slip} remove={(id) => setSlip((s) => s.filter((l) => l.matchId !== id))} clear={() => setSlip([])} now={now} signedIn={signedIn} onPlaced={() => { setBets(null); loadBets(); }} />
    </div>
  );
}

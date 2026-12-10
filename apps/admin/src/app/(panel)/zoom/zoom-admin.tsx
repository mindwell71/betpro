import Link from 'next/link';
import { apiRequest, canWrite, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, Empty, PageHeader } from '@/components/ui';
import { ActionButton } from '@/components/action-button';
import { LocalTime } from '@/components/local-time';
import { PeriodNav, readPeriod } from '@/components/period-nav';
import { setZoomLeagueActiveAction, zoomTickAction } from '../../actions';
import { SettingsForm, TeamForm, type ZoomSettings } from './forms';


interface Team { id: number; name: string; short: string; rating: number; position: number }
interface League { id: number; slug: string; name: string; country: string; active: boolean; latest: { season: number; round: number } | null; teams: Team[] }
interface MatchView { id: number; home: { name: string }; away: { name: string }; score: { home: number; away: number } | null; seedHash: string; seed: string | null }
interface Round { id: number; league: { name: string }; season: number; round: number; kickoffAt: string; endsAt: string; status: string; minute: number; settledAt: string | null; matches: MatchView[]; betting: { matchId: number; bets: number; stakeCents: number }[] }
interface Report { bets: number; players: number; won: number; lost: number; stakeCents: number; paidCents: number; openStakeCents: number; profitCents: number; marginBp: number; byLeague: { league: string; bets: number; stakeCents: number; paidCents: number }[] }
interface Bet { id: number; userId: number; player: { fullName: string | null; phone: string } | null; stakeCents: number; totalOdds: number; potentialPayoutCents: number; payoutCents: number | null; status: string; placedAt: string; legs: { home?: string; away?: string; market: string; pick: string; odds: number; won: boolean | null; score: string | null }[] }

const TABS = [
  ['overview', 'Report & settings'],
  ['schedule', 'Schedule'],
  ['teams', 'Leagues & teams'],
  ['bets', 'Bets'],
] as const;

type Product = 'zoom' | 'virtual';
const NAME: Record<Product, string> = { zoom: 'Zoom Football', virtual: 'Virtual Soccer' };
const PAGE: Record<Product, string> = { zoom: '/zoom', virtual: '/virtual-soccer' };

/** The admin page for one product (Zoom Football or Virtual Soccer: same teams, separate competitions). */
export async function ZoomAdmin({ product, sp }: { product: Product; sp: Record<string, string | undefined> }) {
  const base = PAGE[product];
  const tab = TABS.some(([t]) => t === sp.tab) ? sp.tab! : 'overview';
  const me = await apiRequest<Me>('/me');
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader
        title={NAME[product]}
        subtitle={`${product === 'virtual' ? 'The same 100 teams as Zoom Football in their own leagues, seasons and tables, with 1.5-minute halves by default.' : 'Five virtual leagues (20 teams each, 38-round seasons) playing in turn around the clock.'} Each match’s result is generated from a secret random seed when its round is scheduled, locked in the database, and hidden from everyone (staff too) until full time, so nobody can change or know a result after betting opens.`}
      >
        <form action={zoomTickAction}>
          <ActionButton disabled={!writable} title="Schedule ahead and settle finished rounds now. The worker does this every 5 seconds.">Run now</ActionButton>
        </form>
      </PageHeader>
      <nav className="mb-4 flex flex-wrap gap-1" aria-label={`${NAME[product]} sections`}>
        {TABS.map(([t, label]) => (
          <Link key={t} href={`${base}?tab=${t}`} aria-current={tab === t ? 'page' : undefined} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${tab === t ? 'bg-brand-600 text-white' : 'border border-line hover:bg-surface'}`}>
            {label}
          </Link>
        ))}
      </nav>
      {tab === 'overview' && <Overview product={product} sp={sp} writable={writable} />}
      {tab === 'schedule' && <Schedule product={product} status={sp.status} />}
      {tab === 'teams' && <Teams product={product} writable={writable} />}
      {tab === 'bets' && <Bets product={product} status={sp.status} />}
    </>
  );
}

async function Overview({ product, sp, writable }: { product: Product; sp: Record<string, string | undefined>; writable: boolean }) {
  const api = `/${product}`;
  const p = readPeriod(sp);
  const qs = new URLSearchParams({ period: p.period, ...(p.from && { from: p.from }), ...(p.to && { to: p.to }) });
  const [ov, rep] = await Promise.all([apiRequest<{ settings: ZoomSettings }>(api), p.needsDates ? null : apiRequest<Report>(`${api}/report?${qs}`)]);
  return (
    <>
      <PeriodNav basePath={PAGE[product]} period={p.period} from={p.from} to={p.to} />
      {rep && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['Bets', rep.bets.toLocaleString('en-US'), `${rep.players} players · ${rep.won} won · ${rep.lost} lost`],
            ['Stakes', formatUsd(rep.stakeCents), `${formatUsd(rep.openStakeCents)} still open`],
            ['Winnings paid', formatUsd(rep.paidCents), ''],
            ['Profit (settled bets)', formatUsd(rep.profitCents), `Margin ${(rep.marginBp / 100).toFixed(1)}%`],
          ].map(([label, value, note]) => (
            <Card key={label} className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
              <p className={`mt-1 text-2xl font-bold tabular-nums ${String(label).startsWith('Profit') && rep.profitCents < 0 ? 'text-red-600' : ''}`} data-testid={`zoom-${label}`}>{value}</p>
              {note && <p className="text-xs text-muted">{note}</p>}
            </Card>
          ))}
        </div>
      )}
      {rep && rep.byLeague.length > 0 && (
        <Card className="mb-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase text-muted"><tr><th className="px-4 py-2">League</th><th className="px-4 py-2">Bets</th><th className="px-4 py-2">Stakes</th><th className="px-4 py-2">Paid</th><th className="px-4 py-2">Result</th></tr></thead>
            <tbody className="divide-y divide-line tabular-nums">
              {rep.byLeague.map((l) => (
                <tr key={l.league}><td className="px-4 py-2 font-semibold">{l.league}</td><td className="px-4 py-2">{l.bets}</td><td className="px-4 py-2">{formatUsd(l.stakeCents)}</td><td className="px-4 py-2">{formatUsd(l.paidCents)}</td><td className="px-4 py-2">{formatUsd(l.stakeCents - l.paidCents)}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="px-4 py-2 text-xs text-muted">A bet with matches from several leagues is shared equally between them.</p>
        </Card>
      )}
      <Card className="p-4">
        <h2 className="mb-3 font-bold">Settings</h2>
        <SettingsForm s={ov.settings} disabled={!writable} product={product} />
      </Card>
    </>
  );
}

async function Schedule({ product, status }: { product: Product; status?: string }) {
  const st = status === 'live' || status === 'finished' ? status : 'upcoming';
  const r = await apiRequest<{ data: Round[] }>(`/${product}/rounds?status=${st}&pageSize=12`);
  return (
    <>
      <div className="mb-3 flex gap-1">
        {(['upcoming', 'live', 'finished'] as const).map((s) => (
          <Link key={s} href={`${PAGE[product]}?tab=schedule&status=${s}`} aria-current={st === s ? 'page' : undefined} className={`rounded-lg px-3 py-1 text-sm font-semibold capitalize ${st === s ? 'bg-navy-900 text-white' : 'border border-line'}`}>{s}</Link>
        ))}
      </div>
      {r.data.length === 0 ? (
        <Card><Empty>No rounds here.</Empty></Card>
      ) : (
        <div className="space-y-3">
          {r.data.map((round) => (
            <Card key={round.id} className="overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
                <p className="font-semibold">{round.league.name} · Season {round.season} · Round {round.round}</p>
                <p className="text-xs text-muted">
                  Kick-off <LocalTime iso={round.kickoffAt} /> · full time <LocalTime iso={round.endsAt} /> · {round.status === 'live' ? `live ${round.minute}'` : round.status}
                  {round.settledAt && ' · settled'}
                </p>
              </div>
              <table className="w-full text-sm">
                <tbody className="divide-y divide-line">
                  {round.matches.map((m) => {
                    const b = round.betting.find((x) => x.matchId === m.id);
                    return (
                      <tr key={m.id}>
                        <td className="px-4 py-1.5">{m.home.name} v {m.away.name}</td>
                        <td className="px-4 py-1.5 font-bold tabular-nums">{m.score ? `${m.score.home}-${m.score.away}` : '–'}</td>
                        <td className="px-4 py-1.5 text-xs text-muted">{b?.bets ?? 0} bets · {formatUsd(b?.stakeCents ?? 0)}</td>
                        <td className="max-w-[16rem] truncate px-4 py-1.5 font-mono text-[10px] text-muted" title={m.seed ? `Seed ${m.seed}` : 'Seed shown after full time'}>{m.seed ? `seed ${m.seed.slice(0, 16)}…` : `hash ${m.seedHash.slice(0, 16)}…`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

async function Teams({ product, writable }: { product: Product; writable: boolean }) {
  const ov = await apiRequest<{ leagues: League[] }>(`/${product}`);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Teams are shared by Zoom Football and Virtual Soccer: names and ratings change in both. Pausing a league applies to {NAME[product]} only. Ratings (30–99) set each team’s strength: stronger teams score more and get lower odds. New names and ratings apply to rounds scheduled from now on.</p>
      {ov.leagues.map((l) => (
        <Card key={l.id} className="overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
            <p className="font-bold">{l.name} <span className="text-sm font-normal text-muted">{l.latest ? `Season ${l.latest.season}, round ${l.latest.round}` : 'Not started yet'}</span></p>
            <form action={setZoomLeagueActiveAction.bind(null, product, l.id, !l.active)} className="flex items-center gap-2">
              <span className={`text-xs font-semibold ${l.active ? 'text-green-700' : 'text-muted'}`}>{l.active ? 'Playing' : 'Paused'}</span>
              <ActionButton disabled={!writable} variant={l.active ? 'danger' : 'default'}>{l.active ? 'Pause league' : 'Resume league'}</ActionButton>
            </form>
          </div>
          <ul className="grid gap-x-6 gap-y-1.5 p-4 lg:grid-cols-2">
            {l.teams.map((t) => (
              <li key={t.id}><TeamForm team={t} disabled={!writable} /></li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

async function Bets({ product, status }: { product: Product; status?: string }) {
  const st = status === 'open' || status === 'won' || status === 'lost' ? status : undefined;
  const r = await apiRequest<{ data: Bet[] }>(`/${product}/bets?pageSize=50${st ? `&status=${st}` : ''}`);
  return (
    <>
      <div className="mb-3 flex gap-1">
        {([undefined, 'open', 'won', 'lost'] as const).map((s) => (
          <Link key={s ?? 'all'} href={`${PAGE[product]}?tab=bets${s ? `&status=${s}` : ''}`} aria-current={st === s ? 'page' : undefined} className={`rounded-lg px-3 py-1 text-sm font-semibold capitalize ${st === s ? 'bg-navy-900 text-white' : 'border border-line'}`}>{s ?? 'all'}</Link>
        ))}
      </div>
      <Card className="overflow-x-auto">
        {r.data.length === 0 ? (
          <Empty>No {NAME[product]} bets yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase text-muted"><tr><th className="px-4 py-2">Bet</th><th className="px-4 py-2">Player</th><th className="px-4 py-2">Picks</th><th className="px-4 py-2">Stake</th><th className="px-4 py-2">Result</th></tr></thead>
            <tbody className="divide-y divide-line">
              {r.data.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-2 text-xs">#{b.id}<span className="block text-muted"><LocalTime iso={b.placedAt} /></span></td>
                  <td className="px-4 py-2"><Link href={`/users/${b.userId}`} className="font-semibold text-brand-600 hover:underline">{b.player?.fullName ?? 'Player'}</Link><span className="block text-xs text-muted">{b.player?.phone}</span></td>
                  <td className="px-4 py-2 text-xs">
                    {b.legs.map((l, i) => (
                      <span key={i} className="block">{l.won === true ? '✅' : l.won === false ? '❌' : '⏳'} {l.home} v {l.away}{l.score ? ` (${l.score})` : ''}: {l.pick} @ {l.odds.toFixed(2)}</span>
                    ))}
                  </td>
                  <td className="px-4 py-2 tabular-nums">{formatUsd(b.stakeCents)}<span className="block text-xs text-muted">odds {b.totalOdds.toFixed(2)}</span></td>
                  <td className="px-4 py-2 font-semibold">{b.status === 'won' ? <span className="text-green-700">Won {formatUsd(b.payoutCents ?? 0)}</span> : b.status === 'lost' ? <span className="text-red-600">Lost</span> : <span className="text-amber-700">Open · could win {formatUsd(b.potentialPayoutCents)}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

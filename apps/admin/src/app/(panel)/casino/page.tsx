import Link from 'next/link';
import { headers } from 'next/headers';
import { formatUsd } from '@betpro/shared/commission';
import { staffAllowed } from '@betpro/shared';
import { apiRequest, canWrite, type Me } from '@/lib/api';
import { Card, Empty, PageHeader } from '@/components/ui';
import { AviatorLimitForm } from './limits-form';
import { PeriodNav, readPeriod } from '@/components/period-nav';
import { ProfitChart } from '../analytics/profit-chart';

export const metadata = { title: 'Casino' };

interface Movement {
  id: number;
  userId: number;
  phone: string;
  operation: 'debit' | 'credit' | 'rollback';
  reason: string | null;
  amountCents: number;
  status: 'applied' | 'refused' | 'noop';
  error: string | null;
  gameId: string | null;
  roundId: string | null;
  createdAt: string;
}
interface Report {
  status: { available: boolean; realMoney: boolean; currency: string };
  latest: Movement[];
}
interface Result {
  betsCents: number;
  winsCents: number;
  refundsCents: number;
  profitCents: number;
  marginPct: number | null;
  bets: number;
  players: number;
}
interface PlayerRow extends Result {
  userId: number;
  phone: string;
  name: string | null;
  lastAt: string;
}
interface Dashboard {
  status: Report['status'];
  totals: Result & { rounds: number; averageBetCents: number; biggestWinCents: number; refusedBets: number; refusedForBalance: number; rollbacks: number; newPlayers: number; playingNow: number };
  chart: { unit: 'day' | 'month'; rows: (Result & { bucket: string })[] };
  byProvider: (Result & { id: string; name: string })[];
  byGame: (Result & { id: string; name: string; provider: string })[];
  topPlayers: PlayerRow[];
  biggestWinners: PlayerRow[];
  biggestLosers: PlayerRow[];
  biggestWins: { id: number; userId: number; phone: string; name: string | null; amountCents: number; game: string; at: string }[];
  period: { preset: string; fromDate: string | null; toDate: string | null; timeZone: string };
}

const OP: Record<Movement['operation'], string> = { debit: 'Bet', credit: 'Win', rollback: 'Refund' };
const signed = (c: number) => `${c < 0 ? '−' : ''}${formatUsd(Math.abs(c))}`;
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Harare', dateStyle: 'short', timeStyle: 'short' });
const profitClass = (c: number) => (c < 0 ? 'text-red-600' : 'text-green-700');

function Tile({ label, value, note, testId, className = '' }: { label: string; value: React.ReactNode; note?: string; testId?: string; className?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-1 text-xl font-bold tabular-nums sm:text-2xl ${className}`} data-testid={testId ?? `casino-tile-${label}`}>
        {value}
      </p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </Card>
  );
}

/** Stakes, wins, profit and margin per row (provider or game). */
function ResultTable({ title, first, rows, empty }: { title: string; first: string; rows: { key: string; label: React.ReactNode; r: Result }[]; empty: string }) {
  return (
    <Card className="overflow-x-auto">
      <h2 className="px-4 pt-4 font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <div className="p-4">
          <Empty>{empty}</Empty>
        </div>
      ) : (
        <table className="mt-2 w-full min-w-[640px] text-sm" aria-label={title}>
          <thead className="text-left text-xs uppercase text-muted">
            <tr>
              <th className="px-4 py-2">{first}</th>
              <th className="px-4 py-2 text-right">Bets</th>
              <th className="px-4 py-2 text-right">Staked</th>
              <th className="px-4 py-2 text-right">Wins paid</th>
              <th className="px-4 py-2 text-right">Profit</th>
              <th className="px-4 py-2 text-right">Margin</th>
              <th className="px-4 py-2 text-right">Players</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, label, r }) => (
              <tr key={key} className="border-t border-line">
                <td className="px-4 py-2">{label}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.bets}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatUsd(r.betsCents - r.refundsCents)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatUsd(r.winsCents)}</td>
                <td className={`px-4 py-2 text-right font-semibold tabular-nums ${profitClass(r.profitCents)}`}>{signed(r.profitCents)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.marginPct === null ? '—' : `${r.marginPct}%`}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.players}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

/** Players with their staked amount and result (what the company won or lost on them). */
function PlayerTable({ title, rows, empty, note }: { title: string; rows: PlayerRow[]; empty: string; note: string }) {
  return (
    <Card className="overflow-x-auto">
      <h2 className="px-4 pt-4 font-semibold">{title}</h2>
      <p className="px-4 text-xs text-muted">{note}</p>
      {rows.length === 0 ? (
        <div className="p-4">
          <Empty>{empty}</Empty>
        </div>
      ) : (
        <table className="mt-2 w-full min-w-[560px] text-sm" aria-label={title}>
          <thead className="text-left text-xs uppercase text-muted">
            <tr>
              <th className="px-4 py-2">Player</th>
              <th className="px-4 py-2 text-right">Bets</th>
              <th className="px-4 py-2 text-right">Staked</th>
              <th className="px-4 py-2 text-right">Company result</th>
              <th className="px-4 py-2">Last played</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.userId} className="border-t border-line">
                <td className="px-4 py-2">
                  <Link href={`/users/${p.userId}`} className="text-brand-700 underline">
                    {p.phone}
                  </Link>
                  {p.name && <span className="block text-xs text-muted">{p.name}</span>}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{p.bets}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatUsd(p.betsCents - p.refundsCents)}</td>
                <td className={`px-4 py-2 text-right font-semibold tabular-nums ${profitClass(p.profitCents)}`}>{signed(p.profitCents)}</td>
                <td className="px-4 py-2 whitespace-nowrap text-xs">{when(p.lastAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export default async function CasinoAdminPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = readPeriod(await searchParams);
  const qs = new URLSearchParams({ period: p.period, ...(p.from && { from: p.from }), ...(p.to && { to: p.to }) });
  const [r, d, me, limits] = await Promise.all([
    apiRequest<Report>('/casino'),
    p.needsDates ? null : apiRequest<Dashboard>(`/casino/dashboard?${qs}`),
    apiRequest<Me>('/me'),
    apiRequest<{ aviatorMaxBetCents: number }>('/casino/limits'),
  ]);
  const writable = me.role === 'staff' ? staffAllowed(me.permissions, 'casino', 'manage') : canWrite(me.role);
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'YOUR-DOMAIN';
  const walletUrl = `https://${host.replace(/:\d+$/, '')}/api/casino/hzura/wallet`;
  const range = d?.period.fromDate ? (d.period.fromDate === d.period.toDate ? d.period.fromDate : `${d.period.fromDate} → ${d.period.toDate}`) : 'All time';
  const t = d?.totals;
  return (
    <>
      <PageHeader title="Casino" subtitle="HZURA casino games: profit, players and games. Bets and wins go through players’ main balance." />
      <Card className="mb-4 p-4">
        <h2 className="mb-1 font-bold">Aviator limit</h2>
        <p className="mb-3 text-sm text-muted">
          Bets above this amount on Aviator are refused before the round starts (the player sees &ldquo;The bet is refused&rdquo; and can bet less). It limits what one round can cost
          you. Where the plane flies away is decided by the game maker (Aviator Studio), not by us.
        </p>
        <AviatorLimitForm maxBetCents={limits.aviatorMaxBetCents} writable={writable} />
      </Card>
      <Card className="mb-4 p-4 text-sm">
        <p>
          <span className="font-semibold">Status: </span>
          {!r.status.available ? (
            <span className="font-semibold text-amber-700">
              Not connected. Enter the HZURA API key in{' '}
              <Link href="/integrations" className="underline">
                Keys &amp; integrations
              </Link>
              .
            </span>
          ) : r.status.realMoney ? (
            <span className="font-semibold text-green-700">Connected: real money and demo ({r.status.currency})</span>
          ) : (
            <span className="font-semibold text-amber-700">Demo only: add the wallet signing secret in Keys &amp; integrations for real-money play.</span>
          )}
        </p>
        <p className="mt-2">
          <span className="font-semibold">Wallet address for HZURA: </span>
          <code className="break-all rounded bg-surface px-1.5 py-0.5" data-testid="casino-wallet-url">
            {walletUrl}
          </code>
        </p>
      </Card>

      <PeriodNav basePath="/casino" period={p.period} from={p.from} to={p.to} />
      {d && t && (
        <>
          <p className="mb-3 text-xs text-muted">
            {range} · days follow {d.period.timeZone.replace('_', ' ')} time · profit = bets − wins − refunds
          </p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Casino profit" value={signed(t.profitCents)} className={profitClass(t.profitCents)} note={t.marginPct === null ? 'no bets yet' : `margin ${t.marginPct}% of stakes`} testId="casino-profit" />
            <Tile label="Staked" value={formatUsd(t.betsCents - t.refundsCents)} note={`${formatUsd(t.betsCents)} bet − ${formatUsd(t.refundsCents)} refunded`} />
            <Tile label="Wins paid" value={formatUsd(t.winsCents)} note={t.biggestWinCents ? `biggest win ${formatUsd(t.biggestWinCents)}` : undefined} />
            <Tile label="Playing now" value={t.playingNow} note="players in the last 15 minutes" />
            <Tile label="Players" value={t.players} note={`${t.newPlayers} new to the casino`} />
            <Tile label="Bets" value={t.bets.toLocaleString('en-US')} note={`${t.rounds.toLocaleString('en-US')} game rounds`} />
            <Tile label="Average bet" value={formatUsd(t.averageBetCents)} />
            <Tile label="Refused bets" value={t.refusedBets} note={`${t.refusedForBalance} for low balance · ${t.rollbacks} refunds`} />
          </div>

          <Card className="mt-4 p-4">
            <h2 className="mb-2 font-semibold">Casino profit by {d.chart.unit}</h2>
            <ProfitChart rows={d.chart.rows.map((c) => ({ bucket: c.bucket, sportsbookProfitCents: c.profitCents }))} unit={d.chart.unit} />
          </Card>

          <div className="mt-4 grid gap-4">
            <ResultTable title="By provider" first="Provider" empty="No casino bets in this period." rows={d.byProvider.map((x) => ({ key: x.id, label: x.name, r: x }))} />
            <ResultTable
              title="Top games"
              first="Game"
              empty="No casino bets in this period."
              rows={d.byGame.map((x) => ({
                key: x.id,
                label: (
                  <>
                    <span className="font-semibold">{x.name}</span>
                    <span className="block text-xs text-muted">{x.provider}</span>
                  </>
                ),
                r: x,
              }))}
            />
            <div className="grid gap-4 xl:grid-cols-2">
              <PlayerTable title="Top players" note="By amount staked." rows={d.topPlayers} empty="No casino players in this period." />
              <PlayerTable title="Players who won the most" note="The company lost money on these players (watch for unusual wins)." rows={d.biggestWinners} empty="No player is ahead in this period." />
              <PlayerTable title="Players who lost the most" note="The company's best casino players this period." rows={d.biggestLosers} empty="No player is behind in this period." />
              <Card className="overflow-x-auto">
                <h2 className="px-4 pt-4 font-semibold">Biggest wins</h2>
                {d.biggestWins.length === 0 ? (
                  <div className="p-4">
                    <Empty>No wins in this period.</Empty>
                  </div>
                ) : (
                  <table className="mt-2 w-full min-w-[480px] text-sm" aria-label="Biggest wins">
                    <thead className="text-left text-xs uppercase text-muted">
                      <tr>
                        <th className="px-4 py-2">When</th>
                        <th className="px-4 py-2">Player</th>
                        <th className="px-4 py-2">Game</th>
                        <th className="px-4 py-2 text-right">Win</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.biggestWins.map((w) => (
                        <tr key={w.id} className="border-t border-line">
                          <td className="px-4 py-2 whitespace-nowrap text-xs">{when(w.at)}</td>
                          <td className="px-4 py-2">
                            <Link href={`/users/${w.userId}`} className="text-brand-700 underline">
                              {w.phone}
                            </Link>
                          </td>
                          <td className="px-4 py-2">{w.game}</td>
                          <td className="px-4 py-2 text-right font-semibold tabular-nums">{formatUsd(w.amountCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>
            </div>
          </div>
        </>
      )}

      <Card className="mt-4 overflow-x-auto">
        <h2 className="px-4 pt-4 font-semibold">Latest casino movements</h2>
        {r.latest.length === 0 ? (
          <div className="p-4">
            <Empty>No casino bets yet.</Empty>
          </div>
        ) : (
          <table className="mt-2 w-full min-w-[720px] text-sm" aria-label="Latest casino movements">
            <thead className="text-left text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-2">When</th>
                <th className="px-4 py-2">Player</th>
                <th className="px-4 py-2">Type</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2">Game</th>
                <th className="px-4 py-2">Result</th>
              </tr>
            </thead>
            <tbody>
              {r.latest.map((m) => (
                <tr key={m.id} className="border-t border-line">
                  <td className="px-4 py-2 whitespace-nowrap">{when(m.createdAt)}</td>
                  <td className="px-4 py-2">
                    <Link href={`/users/${m.userId}`} className="text-brand-700 underline">
                      {m.phone}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{OP[m.operation]}</td>
                  <td className="px-4 py-2 text-right font-semibold">{formatUsd(m.amountCents)}</td>
                  <td className="px-4 py-2 text-xs">{m.gameId ?? '—'}</td>
                  <td className="px-4 py-2 text-xs">{m.status === 'applied' ? 'Done' : m.status === 'noop' ? 'No money moved' : `Refused (${(m.error ?? '').replace(/_/g, ' ')})`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

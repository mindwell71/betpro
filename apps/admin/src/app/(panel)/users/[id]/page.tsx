import Link from 'next/link';
import { DeletePlayerForm } from './delete-form';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { apiRequest, ApiError, canWrite, type AdminPlayer, type Me } from '@/lib/api';
import { formatUsd } from '@/lib/money';
import { Card, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { MoneyForm } from './money-form';
import { PasswordForm, ProfileForm, StaffViewButton } from './account-tools';
import { messagePlayerAction, setPlayerFrozenAction } from '../../../actions';
import { staffAllowed } from '@betpro/shared';
import { ActionButton } from '@/components/action-button';

export const metadata = { title: 'Player' };

interface Entry { id: number; amountCents: number; balanceAfterCents: number; createdAt: string; kind: string; description: string | null }

export default async function PlayerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  let wallet: { balanceCents: number; bonusBalanceCents?: number; history: { data: Entry[]; total: number } };
  try {
    wallet = await apiRequest(`/players/${id}/wallet?pageSize=30`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  type Round = { round: string; game: string; stakeCents: number; winCents: number; refundCents: number; netCents: number; result: 'won' | 'lost' | 'refunded' | 'refused'; at: string };
  const [me, player, casino] = await Promise.all([
    apiRequest<Me>('/me'),
    apiRequest<AdminPlayer>(`/players/${id}`),
    apiRequest<{ data: Round[]; total: number }>(`/casino/players/${id}/history?pageSize=30`).catch(() => null),
  ]);
  const writable = canWrite(me.role);

  return (
    <>
      <Link href="/users" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-ink"><ChevronLeft className="size-4" /> Players</Link>
      <PageHeader title={player.fullName ?? `Player #${id}`} subtitle={`${player.phone} · ${player.status}`}>
        {(me.role !== 'staff' || staffAllowed(me.permissions, 'support', 'view')) && (
          <form action={messagePlayerAction.bind(null, Number(id))}>
            <ActionButton variant="primary">💬 Message this player</ActionButton>
          </form>
        )}
        <Link href={`/bets?player=${id}`} className="rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold">View tickets</Link>
      </PageHeader>
      {player.frozenAt && player.status !== 'suspended' && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-blue-50 p-3 text-sm text-blue-900 ring-1 ring-blue-200">
          <span><b>Frozen</b> since <LocalTime iso={player.frozenAt} />{player.frozenReason ? ` — ${player.frozenReason}` : ''}. The player cannot bet, cash out, withdraw or claim offers.</span>
          {writable && (
            <form action={setPlayerFrozenAction.bind(null, player.id, false)} className="ml-auto">
              <ActionButton>Unfreeze</ActionButton>
            </form>
          )}
        </div>
      )}
      {player.money && (
        <section aria-label="Player money" className="mb-4 grid grid-cols-2 gap-2.5 md:grid-cols-5">
          <Card className="p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Total deposits</p>
            <p className="mt-1 text-xl font-black tabular-nums text-green-700" data-testid="player-deposited">{formatUsd(player.money.depositedAfterFeesCents ?? player.money.depositedCents)}</p>
            <p className="text-xs text-muted">
              After gateway fee · {formatUsd(player.money.depositedCents)} paid in · {player.money.depositCount} deposit{player.money.depositCount === 1 ? '' : 's'}
            </p>
          </Card>
          <Card className="p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Total withdrawn</p>
            <p className="mt-1 text-xl font-black tabular-nums text-red-600" data-testid="player-withdrawn">{formatUsd(player.money.withdrawnCents)}</p>
            <p className="text-xs text-muted">
              {player.money.withdrawalCount} sent{player.money.pendingWithdrawalsCents > 0 ? ` · ${formatUsd(player.money.pendingWithdrawalsCents)} waiting` : ''}
            </p>
          </Card>
          <Card className="p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Total staked</p>
            <p className="mt-1 text-xl font-black tabular-nums" data-testid="player-staked">{formatUsd(player.money.totalStakedCents ?? 0)}</p>
            <p className="text-xs text-muted">
              Sports {formatUsd(player.money.sportsStakedCents ?? 0)} · Casino {formatUsd(player.money.casinoStakedCents ?? 0)}
            </p>
          </Card>
          <Card className="p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Deposits − withdrawals</p>
            <p className={`mt-1 text-xl font-black tabular-nums ${player.money.netCents < 0 ? 'text-red-600' : ''}`} data-testid="player-net">{formatUsd(player.money.netCents)}</p>
            <p className="text-xs text-muted">{player.money.netCents < 0 ? 'Has taken out more than put in' : 'Put in more than taken out'}</p>
          </Card>
          <Card className="p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Gateway fees ({player.money.gatewayFeeBp / 100}%)</p>
            <p className="mt-1 text-xl font-black tabular-nums text-amber-700" data-testid="player-gateway-fees">{formatUsd(player.money.gatewayFeesCents)}</p>
            <p className="text-xs text-muted">On {formatUsd(player.money.gatewayDepositedCents)} paid through the gateway; a cost to the business</p>
          </Card>
        </section>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4">
          <p className="text-sm text-muted">Balance</p>
          <p className="text-3xl font-black tabular-nums">{formatUsd(wallet.balanceCents)}</p>
          <p className="mt-1 text-sm text-muted">
            Bonus account <b className="tabular-nums text-ink">{formatUsd(wallet.bonusBalanceCents ?? 0)}</b>
          </p>
          {writable && player.status === 'active' && (
            <div className="mt-4 border-t border-line pt-4">
              <h2 className="mb-2 font-bold">Add or subtract funds</h2>
              <MoneyForm playerId={Number(id)} />
            </div>
          )}
          {writable && (
            <div className="mt-4 space-y-4 border-t border-line pt-4">
              <h2 className="font-bold">Account</h2>
              {player.status === 'active' && <StaffViewButton playerId={Number(id)} />}
              {player.status === 'active' && !player.frozenAt && (
                <form action={setPlayerFrozenAction.bind(null, player.id, true)}>
                  <ActionButton title="Block betting, withdrawals and offers (player can still log in)">Freeze account</ActionButton>
                </form>
              )}
              {player.signupIp && <p className="text-xs text-muted">Signed up from network address {player.signupIp}</p>}
              <ProfileForm playerId={Number(id)} fullName={player.fullName} phone={player.phone} />
              <PasswordForm playerId={Number(id)} />
            </div>
          )}
          {me.role === 'owner' && player.status !== 'deleted' && (
            <div className="mt-4 border-t border-line pt-4">
              <DeletePlayerForm playerId={Number(id)} />
            </div>
          )}
        </Card>
        <Card className="overflow-hidden lg:col-span-2">
          <h2 className="border-b border-line px-4 py-3 font-bold">Wallet history <span className="text-sm font-normal text-muted">({wallet.history.total})</span></h2>
          {wallet.history.data.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted">No transactions yet.</p>
          ) : (
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {wallet.history.data.map((e) => (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap px-4 py-2 text-xs text-muted"><LocalTime iso={e.createdAt} /></td>
                    <td className="px-4 py-2"><span className="font-semibold capitalize">{e.kind}</span> <span className="text-xs text-muted">{e.description}</span></td>
                    <td className={`px-4 py-2 text-right font-semibold tabular-nums ${e.amountCents > 0 ? 'text-green-700' : ''}`}>{e.amountCents > 0 ? '+' : '−'}{formatUsd(Math.abs(e.amountCents))}</td>
                    <td className="px-4 py-2 text-right text-xs tabular-nums text-muted">{formatUsd(e.balanceAfterCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      {casino && (
        <Card className="mt-4 overflow-hidden">
          <h2 className="border-b border-line px-4 py-3 font-bold">
            Casino bets <span className="text-sm font-normal text-muted">({casino.total} rounds)</span>
          </h2>
          {casino.data.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted">No casino bets yet.</p>
          ) : (
            <table className="w-full text-sm" aria-label="Casino bets">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">When</th>
                  <th className="px-2 py-2 font-medium">Game</th>
                  <th className="px-2 py-2 text-right font-medium">Stake</th>
                  <th className="px-2 py-2 text-right font-medium">Won</th>
                  <th className="px-2 py-2 font-medium">Result</th>
                  <th className="px-4 py-2 text-right font-medium">Player +/−</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {casino.data.map((b) => (
                  <tr key={b.round}>
                    <td className="whitespace-nowrap px-4 py-2 text-xs text-muted"><LocalTime iso={b.at} /></td>
                    <td className="px-2 py-2 font-semibold">{b.game}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatUsd(b.stakeCents)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{b.winCents ? formatUsd(b.winCents) : '–'}</td>
                    <td className="px-2 py-2 capitalize">{b.result}{b.refundCents > 0 ? ` (${formatUsd(b.refundCents)} back)` : ''}</td>
                    <td className={`px-4 py-2 text-right font-semibold tabular-nums ${b.netCents > 0 ? 'text-red-600' : b.netCents < 0 ? 'text-green-700' : 'text-muted'}`}>
                      {b.netCents > 0 ? '+' : b.netCents < 0 ? '−' : ''}{formatUsd(Math.abs(b.netCents))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
    </>
  );
}

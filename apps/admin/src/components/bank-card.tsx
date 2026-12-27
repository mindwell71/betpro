import Link from 'next/link';
import { formatUsd } from '@/lib/money';
import { Card } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { BankForm } from './bank-form';

export type Bank = {
  check: { id: number; amountCents: number; note: string | null; at: string } | null;
  balanceCents: number | null;
  owed?: { playersCents: number; pendingWithdrawalsCents: number; agentsCents: number; workersCents: number; totalCents: number };
  ownCents?: number;
  since: { depositsCents: number; investedCents: number; withdrawalsCents: number; expensesCents: number; gatewayFeesCents: number; gatewayFeeBp: number; partnersCents: number; siteProfitCents: number } | null;
  days: { day: string; depositsCents: number; investedCents: number; withdrawalsCents: number; expensesCents: number; gatewayFeesCents: number; partnersCents: number; changeCents: number; balanceCents: number }[];
  history: { id: number; amountCents: number; note: string | null; at: string }[];
};

/** Money in the bank: the amount the owner typed, kept up to date by the site. */
export function BankCard({ bank, showLink = false }: { bank: Bank; showLink?: boolean }) {
  const s = bank.since;
  return (
    <section aria-label="Money in the business" className="mb-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-bold">Money in the business (bank, EcoCash, cash)</h2>
          {showLink && <Link href="/finance#bank" className="text-sm font-semibold text-brand-600">Day by day</Link>}
        </div>
        {bank.check && s && bank.balanceCents !== null ? (
          <>
            {/* The business's money: what is held minus what belongs to players (it is not the business's). */}
            <p className="mt-2 flex flex-wrap items-baseline justify-between gap-2 rounded-xl border-2 border-green-600 bg-surface px-4 py-3">
              <span>
                <span className="block font-bold">Money in the business now</span>
                <span className="block text-xs text-muted">Players&apos; money already taken off. Goes up when players lose, down when they win.</span>
              </span>
              <span className={`text-2xl font-black tabular-nums ${(bank.ownCents ?? bank.balanceCents) < 0 ? 'text-red-600' : 'text-green-700'}`} data-testid="bank-own">
                {formatUsd(bank.ownCents ?? bank.balanceCents)}
              </span>
            </p>
            {bank.owed && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-line px-4 py-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">Total held (bank, EcoCash, cash)</p>
                  <p className="text-lg font-black tabular-nums" data-testid="bank-now">{formatUsd(bank.balanceCents)}</p>
                  <p className="text-xs text-muted">Everything you hold, players&apos; money included.</p>
                </div>
                <div className="rounded-xl border border-line px-4 py-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">− Players&apos; money (not the business&apos;s)</p>
                  <p className="text-lg font-black tabular-nums text-amber-700" data-testid="bank-owed">{formatUsd(bank.owed.totalCents)}</p>
                  <p className="text-xs text-muted">
                    Balances {formatUsd(bank.owed.playersCents)} · withdrawals waiting {formatUsd(bank.owed.pendingWithdrawalsCents)} · agents {formatUsd(bank.owed.agentsCents)} · workers{' '}
                    {formatUsd(bank.owed.workersCents)}
                  </p>
                </div>
              </div>
            )}
            <ul className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
              <li className="flex justify-between"><span className="text-muted">You typed (<LocalTime iso={bank.check.at} />)</span><b className="tabular-nums">{formatUsd(bank.check.amountCents)}</b></li>
              <li className="flex justify-between"><span className="text-muted">+ Players&apos; deposits since</span><b className="tabular-nums text-green-700" data-testid="bank-deposits">+ {formatUsd(s.depositsCents)}</b></li>
              <li className="flex justify-between"><span className="text-muted">+ Money invested since</span><b className="tabular-nums text-green-700">+ {formatUsd(s.investedCents)}</b></li>
              <li className="flex justify-between"><span className="text-muted">− Withdrawals sent since</span><b className="tabular-nums text-red-600" data-testid="bank-withdrawals">− {formatUsd(s.withdrawalsCents)}</b></li>
              <li className="flex justify-between"><span className="text-muted">− Expenses since</span><b className="tabular-nums text-red-600" data-testid="bank-expenses">− {formatUsd(s.expensesCents)}</b></li>
              <li className="flex justify-between"><span className="text-muted">− Gateway fees since ({s.gatewayFeeBp / 100}% of deposits)</span><b className="tabular-nums text-red-600" data-testid="bank-gateway">− {formatUsd(s.gatewayFeesCents)}</b></li>
              <li className="flex justify-between"><span className="text-muted">− Paid to partners since</span><b className="tabular-nums text-red-600">− {formatUsd(s.partnersCents)}</b></li>
            </ul>
            <p className="mt-2 text-xs text-muted">
              The total changes only when money really comes in or goes out: deposits, investments, withdrawals sent, expenses, gateway fees and partner payments. Bets
              move money between players and the business, which shows in the two boxes above. Site profit since you typed it: <b className={s.siteProfitCents < 0 ? 'text-red-600' : 'text-green-700'}>{formatUsd(s.siteProfitCents)}</b>. Profit is already inside the money above
              (deposits in, withdrawals out), so it is shown, not added twice. Count your real money from time to time and correct the amount below.
            </p>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted">
            Type the total money now in the business (bank, EcoCash and cash together). The site starts recording from that moment: it adds players&apos; deposits and money invested, and takes
            off withdrawals sent, expenses and partner payments by itself.
          </p>
        )}
        <div className="mt-3 border-t border-line pt-3">
          <BankForm hasBalance={Boolean(bank.check)} />
        </div>
      </Card>
    </section>
  );
}

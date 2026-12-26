'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import type { BettingSettings } from '@/lib/api';
import { LATE_MARKET_GROUPS, LATE_MARKET_GROUP_IDS } from '@betpro/shared/live-markets';
import { saveBettingSettingsAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

export function SettingsForm({ s, d, disabled }: { s: BettingSettings; d: BettingSettings; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveBettingSettingsAction, {});
  const num = (name: string, label: string, value: number, def: number, props: React.InputHTMLAttributes<HTMLInputElement>, note?: string) => (
    <label className="text-sm font-semibold">
      {label}
      <input name={name} type="number" required defaultValue={value} disabled={disabled} className={inputCls} {...props} />
      <span className="mt-0.5 block text-xs font-normal text-muted">{note ? `${note} · ` : ''}Default {def}</span>
    </label>
  );
  const usd = (c: number) => c / 100;
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <FormMessages state={state} />
      <fieldset className="col-span-full flex flex-wrap gap-6 rounded-lg border border-line p-3">
        <legend className="px-1 text-sm font-semibold">Switches</legend>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="bettingEnabled" defaultChecked={s.bettingEnabled} disabled={disabled} className="size-4" /> Accept bets
          <span className="font-normal text-muted">(untick to pause all betting)</span>
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="liveBettingEnabled" defaultChecked={s.liveBettingEnabled} disabled={disabled} className="size-4" /> Live betting
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="cashoutEnabled" defaultChecked={s.cashoutEnabled} disabled={disabled} className="size-4" /> Cash out
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="combinedEnabled" defaultChecked={s.combinedEnabled} disabled={disabled} className="size-4" /> COMBINED bets
        </label>
      </fieldset>
      {num('minStakeUsd', 'Minimum stake ($)', usd(s.minStakeCents), usd(d.minStakeCents), { min: 0.01, step: 0.01 })}
      {num('maxStakeUsd', 'Maximum stake ($)', usd(s.maxStakeCents), usd(d.maxStakeCents), { min: 0.01, step: 0.01 })}
      {num('maxPayoutUsd', 'Maximum win per ticket ($)', usd(s.maxPayoutCents), usd(d.maxPayoutCents), { min: 0.01, step: 0.01 })}
      {num('maxSelections', 'Most selections per ticket', s.maxSelections, d.maxSelections, { min: 1, max: 50, step: 1 })}
      {num('postponedVoidHours', 'Void a selection if not started after (hours)', s.postponedVoidHours, d.postponedVoidHours, { min: 0.25, max: 240, step: 0.25 })}
      {num('postponedDeductionPercent', 'Postponement rule: % taken off the winnings', s.postponedDeductionBp / 100, d.postponedDeductionBp / 100, { min: 0, max: 90, step: 0.01 }, 'When a ticket that had a match removed for not starting in time wins')}
      {num('liveBetDelaySeconds', 'Live bet delay (seconds)', s.liveBetDelaySeconds, d.liveBetDelaySeconds, { min: 0, max: 30, step: 1 })}
      {num('liveOddsMaxAgeSeconds', 'Suspend live odds older than (seconds)', s.liveOddsMaxAgeSeconds, d.liveOddsMaxAgeSeconds, { min: 5, max: 600, step: 1 })}
      {num('liveGoalLockSeconds', 'Lock live prices after a goal (seconds)', s.liveGoalLockSeconds, d.liveGoalLockSeconds, { min: 0, max: 600, step: 1 })}
      {num('liveCutoffMinute', 'Close live betting and cash out at minute', s.liveCutoffMinute, d.liveCutoffMinute, { min: 1, max: 130, step: 1 })}
      <fieldset className="col-span-full grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">Markets that stay open after live betting closes</legend>
        <p className="col-span-full text-xs text-muted">
          Live betting closes at the minute above. The kinds of market ticked here stay open longer, until the minute below. Options the score has already decided (for example Under 1.5 once two goals are in) are always locked and hidden, whatever the time.
        </p>
        <div className="grid gap-1.5">
          {LATE_MARKET_GROUP_IDS.map((g) => (
            <label key={g} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="liveLateMarkets" value={g} defaultChecked={s.liveLateMarkets.includes(g)} disabled={disabled} className="size-4" /> {LATE_MARKET_GROUPS[g]}
            </label>
          ))}
        </div>
        {num('liveLateCutoffMinute', 'Close the ticked markets at minute', s.liveLateCutoffMinute, d.liveLateCutoffMinute, { min: 1, max: 130, step: 1 }, 'Must be later than the usual closing minute to make a difference, e.g. 88')}
      </fieldset>
      {num('liveRedCardLockSeconds', 'Lock live prices after a red card (seconds)', s.liveRedCardLockSeconds, d.liveRedCardLockSeconds, { min: 0, max: 600, step: 1 }, '0 = off')}
      {num('liveBigLeadGoals', 'Lock the leading team’s prices when it leads by (goals)', s.liveBigLeadGoals, d.liveBigLeadGoals, { min: 0, max: 10, step: 1 }, 'Its win, double chances with it and draw no bet on it. Unlocks when the lead drops. 0 = off')}
      {num('liveMinOdds', 'Lock live prices below', s.liveMinOddsMilli / 1000, d.liveMinOddsMilli / 1000, { min: 1, max: 3, step: 0.01 }, '1.00 = off')}
      {num('combinedMarginPercent', 'COMBINED margin (%)', s.combinedMarginBp / 100, d.combinedMarginBp / 100, { min: 0, max: 50, step: 0.01 }, 'On the fair combined price')}
      {num('cashoutPercent', 'Cash-out deduction (% taken off the value)', s.cashoutMarginBp / 100, d.cashoutMarginBp / 100, { min: 0, max: 50, step: 0.01 }, 'On top of the margin in the odds')}
      <p className="col-span-full rounded-lg bg-brand-50 px-3 py-2 text-sm">
        The one losing match refund has its own page: <Link href="/refunds" className="font-semibold text-brand-700 underline">Loss refunds</Link>.
      </p>
      <fieldset className="col-span-full grid gap-4 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="px-1 text-sm font-semibold">Deposits (Dischub)</legend>
        <div className="col-span-full flex flex-wrap gap-5">
          {(
            [
              ['depositEcocash', 'EcoCash deposits', s.depositEcocash],
              ['depositInnbucks', 'InnBucks deposits', s.depositInnbucks],
              ['depositCard', 'Card deposits (Visa / Mastercard / ZimSwitch)', s.depositCard],
            ] as const
          ).map(([name, label, on]) => (
            <label key={name} className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" name={name} defaultChecked={on} disabled={disabled} className="size-4" /> {label}
            </label>
          ))}
        </div>
        {num('minDepositUsd', 'Minimum deposit ($)', usd(s.minDepositCents), usd(d.minDepositCents), { min: 0.01, step: 0.01 })}
        {num('maxDepositUsd', 'Maximum deposit ($)', usd(s.maxDepositCents), usd(d.maxDepositCents), { min: 0.01, step: 0.01 })}
        <label className="col-span-full flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="zigDepositsEnabled" defaultChecked={s.zigDepositsEnabled} disabled={disabled} className="size-4" /> ZiG deposits (changed to US dollars when they arrive)
        </label>
        {num('zigPerUsd', 'ZiG per $1 (exchange rate)', s.zigPerUsdMilli / 1000, d.zigPerUsdMilli / 1000, { min: 0.001, step: 0.001 }, 'A ZiG deposit adds ZiG ÷ this rate in US dollars. Players see the rate before they pay; each deposit keeps the rate it started with.')}
        <p className="col-span-full text-xs text-muted">Deposits work once the Dischub API key and merchant email are saved in Keys &amp; integrations. Money is added only after Dischub confirms the payment.</p>
      </fieldset>
      <fieldset className="col-span-full grid gap-4 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="px-1 text-sm font-semibold">Withdrawals (EcoCash)</legend>
        <div className="col-span-full flex flex-wrap gap-5">
          {(
            [
              ['withdrawalsEnabled', 'Withdrawal requests', s.withdrawalsEnabled],
            ] as const
          ).map(([name, label, on]) => (
            <label key={name} className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" name={name} defaultChecked={on} disabled={disabled} className="size-4" /> {label}
            </label>
          ))}
        </div>
        <fieldset className="col-span-full" aria-label="Withdrawal days">
          <legend className="mb-1 text-sm font-semibold">Days players can ask for a withdrawal</legend>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <label key={d} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-sm font-semibold has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
                <input type="checkbox" name="withdrawalDay" value={d} defaultChecked={(s.withdrawalDays ?? [0, 1, 2, 3, 4, 5, 6]).includes(d)} disabled={disabled} className="size-4" />
                {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">On other days the withdraw screen tells players which days are open. Requests already made are still paid as usual.</p>
        </fieldset>
        {num('minWithdrawalUsd', 'Minimum withdrawal ($)', usd(s.minWithdrawalCents), usd(d.minWithdrawalCents), { min: 0.01, step: 0.01 })}
        {num('maxWithdrawalUsd', 'Maximum withdrawal ($)', usd(s.maxWithdrawalCents), usd(d.maxWithdrawalCents), { min: 0.01, step: 0.01 })}
        <p className="col-span-full text-sm text-muted">Withdrawals have no fee: players always receive the full amount.</p>
        <p className="col-span-full text-sm text-muted">A withdrawal always cancels unused free bets and takes back money won with free bets since the last withdrawal.</p>
      </fieldset>
      <fieldset className="col-span-full grid gap-4 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="px-1 text-sm font-semibold">Free-bet tickets</legend>
        {num('freeBetMaxSelections', 'Free bet: maximum selections (teams)', s.freeBetMaxSelections, d.freeBetMaxSelections, { min: 1, max: 50, step: 1 })}
        {num('freeBetMinTotalOdds', 'Free bet: minimum total odds', s.freeBetMinTotalOddsMilli / 1000, d.freeBetMinTotalOddsMilli / 1000, { min: 1, step: 0.01 }, '1.00 = no minimum · each selection can have any odds')}
      </fieldset>
      <fieldset className="col-span-full grid gap-4 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="px-1 text-sm font-semibold">Bonus tickets (paid from the bonus account)</legend>
        <label className="col-span-full flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="bonusBettingEnabled" defaultChecked={s.bonusBettingEnabled} disabled={disabled} className="size-4" /> Allow bonus tickets
        </label>
        {num('bonusMinSelections', 'Minimum selections', s.bonusMinSelections, d.bonusMinSelections, { min: 1, max: 50, step: 1 })}
        {num('bonusMaxSelections', 'Maximum selections (teams)', s.bonusMaxSelections, d.bonusMaxSelections, { min: 1, max: 50, step: 1 })}
        {num('bonusMinSelectionOdds', 'Minimum odds per selection', s.bonusMinSelectionOddsMilli / 1000, d.bonusMinSelectionOddsMilli / 1000, { min: 1, step: 0.01 })}
        {num('bonusMinTotalOdds', 'Minimum total odds', s.bonusMinTotalOddsMilli / 1000, d.bonusMinTotalOddsMilli / 1000, { min: 1, step: 0.01 })}
        {num('bonusMaxWinUsd', 'Maximum win per bonus ticket ($)', usd(s.bonusMaxWinCents), usd(d.bonusMaxWinCents), { min: 0, step: 0.01 }, '0 = no limit')}
        {num('bonusExpiryHours', 'Bonus money expires after (hours)', s.bonusExpiryHours, d.bonusExpiryHours, { min: 1, max: 8760, step: 1 }, 'New bonuses · 6 = six hours · 24 = one day')}
        <input type="hidden" name="depositBonusWagering" value={s.depositBonusWagering} />
      </fieldset>
      <fieldset className="col-span-full grid gap-4 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="px-1 text-sm font-semibold">Free spins (Aviator)</legend>
        <label className="col-span-full flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="freeSpinsEnabled" defaultChecked={s.freeSpinsEnabled} disabled={disabled} className="size-4" /> Allow giving free spins
        </label>
        {num('freeSpinValueUsd', 'Default value per spin ($)', usd(s.freeSpinValueCents), usd(d.freeSpinValueCents), { min: 0.01, step: 0.01 })}
        {num('freeSpinMaxSpins', 'Most spins at a time', s.freeSpinMaxSpins, d.freeSpinMaxSpins, { min: 1, max: 1000, step: 1 })}
        {num('freeSpinMaxWinUsd', 'Maximum win per batch ($)', usd(s.freeSpinMaxWinCents), usd(d.freeSpinMaxWinCents), { min: 0, step: 0.01 }, '0 = no limit')}
        {num('freeSpinExpiryDays', 'Free spins expire after (days)', s.freeSpinExpiryDays, d.freeSpinExpiryDays, { min: 1, max: 90, step: 1 })}
      </fieldset>
      <div className="flex items-end">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Save settings'}</button>
      </div>
    </form>
  );
}

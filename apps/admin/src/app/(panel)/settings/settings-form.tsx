'use client';

import { useActionState } from 'react';
import type { BettingSettings } from '@/lib/api';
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
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="oneLossRefundEnabled" defaultChecked={s.oneLossRefundEnabled} disabled={disabled} className="size-4" /> One losing match refund
        </label>
      </fieldset>
      {num('minStakeUsd', 'Minimum stake ($)', usd(s.minStakeCents), usd(d.minStakeCents), { min: 0.01, step: 0.01 })}
      {num('maxStakeUsd', 'Maximum stake ($)', usd(s.maxStakeCents), usd(d.maxStakeCents), { min: 0.01, step: 0.01 })}
      {num('maxPayoutUsd', 'Maximum win per ticket ($)', usd(s.maxPayoutCents), usd(d.maxPayoutCents), { min: 0.01, step: 0.01 })}
      {num('maxSelections', 'Most selections per ticket', s.maxSelections, d.maxSelections, { min: 1, max: 50, step: 1 })}
      {num('houseCommissionPercent', 'Company commission (% of net winnings)', s.houseCommissionBp / 100, d.houseCommissionBp / 100, { min: 0, max: 100, step: 0.01 }, 'New tickets only')}
      {num('postponedVoidHours', 'Void a selection if not started after (hours)', s.postponedVoidHours, d.postponedVoidHours, { min: 0.25, max: 240, step: 0.25 })}
      {num('liveBetDelaySeconds', 'Live bet delay (seconds)', s.liveBetDelaySeconds, d.liveBetDelaySeconds, { min: 0, max: 30, step: 1 })}
      {num('liveOddsMaxAgeSeconds', 'Suspend live odds older than (seconds)', s.liveOddsMaxAgeSeconds, d.liveOddsMaxAgeSeconds, { min: 5, max: 600, step: 1 })}
      {num('liveGoalLockSeconds', 'Lock live prices after a goal (seconds)', s.liveGoalLockSeconds, d.liveGoalLockSeconds, { min: 0, max: 600, step: 1 })}
      {num('liveCutoffMinute', 'Close live betting and cash out at minute', s.liveCutoffMinute, d.liveCutoffMinute, { min: 1, max: 130, step: 1 })}
      {num('combinedMarginPercent', 'COMBINED margin (%)', s.combinedMarginBp / 100, d.combinedMarginBp / 100, { min: 0, max: 50, step: 0.01 }, 'On the fair combined price')}
      {num('cashoutPercent', 'Cash-out deduction (% taken off the value)', s.cashoutMarginBp / 100, d.cashoutMarginBp / 100, { min: 0, max: 50, step: 0.01 }, 'On top of the margin in the odds')}
      <fieldset className="col-span-full grid gap-4 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="px-1 text-sm font-semibold">One losing match refund</legend>
        <p className="col-span-full text-xs text-muted">
          Tickets with total odds above the minimum and exactly one losing match get back (total odds ÷ divisor) ÷ losing match odds, in dollars. Not multiplied by the stake.
        </p>
        {num('oneLossMinOdds', 'Total odds must be above', s.oneLossMinOddsMilli / 1000, d.oneLossMinOddsMilli / 1000, { min: 2, step: 0.01 })}
        {num('oneLossDivisor', 'Divisor', s.oneLossDivisorMilli / 1000, d.oneLossDivisorMilli / 1000, { min: 1, step: 0.001 })}
        {num('oneLossMinStakeUsd', 'Only for stakes of at least ($)', usd(s.oneLossMinStakeCents), usd(d.oneLossMinStakeCents), { min: 0, step: 0.01 }, '0 = any stake')}
        {num('oneLossMaxRefundUsd', 'Largest refund ($)', usd(s.oneLossMaxRefundCents), usd(d.oneLossMaxRefundCents), { min: 0, step: 0.01 }, '0 = no limit')}
      </fieldset>
      <fieldset className="col-span-full grid gap-4 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="px-1 text-sm font-semibold">Deposits (Paynow) and withdrawals (EcoCash)</legend>
        <div className="col-span-full flex flex-wrap gap-5">
          {(
            [
              ['depositEcocash', 'EcoCash deposits', s.depositEcocash],
              ['depositOnemoney', 'OneMoney deposits', s.depositOnemoney],
              ['depositInnbucks', 'InnBucks deposits', s.depositInnbucks],
              ['depositCard', 'Visa / Mastercard deposits', s.depositCard],
              ['withdrawalsEnabled', 'Withdrawal requests', s.withdrawalsEnabled],
            ] as const
          ).map(([name, label, on]) => (
            <label key={name} className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" name={name} defaultChecked={on} disabled={disabled} className="size-4" /> {label}
            </label>
          ))}
        </div>
        {num('minDepositUsd', 'Minimum deposit ($)', usd(s.minDepositCents), usd(d.minDepositCents), { min: 0.01, step: 0.01 })}
        {num('maxDepositUsd', 'Maximum deposit ($)', usd(s.maxDepositCents), usd(d.maxDepositCents), { min: 0.01, step: 0.01 })}
        {num('minWithdrawalUsd', 'Minimum withdrawal ($)', usd(s.minWithdrawalCents), usd(d.minWithdrawalCents), { min: 0.01, step: 0.01 })}
        {num('maxWithdrawalUsd', 'Maximum withdrawal ($)', usd(s.maxWithdrawalCents), usd(d.maxWithdrawalCents), { min: 0.01, step: 0.01 })}
      </fieldset>
      <fieldset className="col-span-full grid gap-4 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="px-1 text-sm font-semibold">Bonus tickets (paid from the bonus account)</legend>
        <label className="col-span-full flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="bonusBettingEnabled" defaultChecked={s.bonusBettingEnabled} disabled={disabled} className="size-4" /> Allow bonus tickets
        </label>
        {num('bonusMinSelections', 'Minimum selections', s.bonusMinSelections, d.bonusMinSelections, { min: 1, max: 50, step: 1 })}
        {num('bonusMinSelectionOdds', 'Minimum odds per selection', s.bonusMinSelectionOddsMilli / 1000, d.bonusMinSelectionOddsMilli / 1000, { min: 1, step: 0.01 })}
        {num('bonusMinTotalOdds', 'Minimum total odds', s.bonusMinTotalOddsMilli / 1000, d.bonusMinTotalOddsMilli / 1000, { min: 1, step: 0.01 })}
        {num('bonusMaxWinUsd', 'Maximum win per bonus ticket ($)', usd(s.bonusMaxWinCents), usd(d.bonusMaxWinCents), { min: 0, step: 0.01 }, '0 = no limit')}
        {num('bonusExpiryDays', 'Bonus money expires after (days)', s.bonusExpiryDays, d.bonusExpiryDays, { min: 1, max: 365, step: 1 }, 'New bonuses')}
        {num('depositBonusWagering', 'Deposit bonus wagering (× the bonus)', s.depositBonusWagering, d.depositBonusWagering, { min: 0, max: 50, step: 1 }, '0 = none · new deposit bonuses')}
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

'use client';

import { useActionState } from 'react';
import { FRAUD_ACTIONS, FRAUD_RULE_NAMES, type FraudRule, type FraudSettings } from '@betpro/shared';
import { saveFraudSettingsAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

const ACTION_TEXT = { off: 'Off', flag: 'Flag for review', freeze: 'Freeze account', suspend: 'Suspend account' } as const;

export function FraudSettingsForm({ settings, disabled }: { settings: FraudSettings; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveFraudSettingsAction, {});
  const rule = (k: FraudRule, extra?: React.ReactNode) => (
    <fieldset className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-3">
      <legend className="px-1 text-sm font-bold">{FRAUD_RULE_NAMES[k]}</legend>
      <label className="text-sm font-semibold">
        When detected
        <select name={`${k}.action`} defaultValue={settings[k].action} className={inputCls} disabled={disabled}>
          {FRAUD_ACTIONS.map((a) => <option key={a} value={a}>{ACTION_TEXT[a]}</option>)}
        </select>
      </label>
      {extra}
    </fieldset>
  );
  const num = (name: string, label: string, value: number, min: number, max: number) => (
    <label className="text-sm font-semibold">
      {label}
      <input name={name} type="number" min={min} max={max} step={1} defaultValue={value} required disabled={disabled} className={inputCls} />
    </label>
  );
  return (
    <form action={action} className="grid gap-3">
      <FormMessages state={state} />
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" name="enabled" defaultChecked={settings.enabled} disabled={disabled} /> Anti-fraud checks on</label>
      {rule('betVelocity', num('betVelocity.maxTicketsPerMinute', 'Max tickets per minute', settings.betVelocity.maxTicketsPerMinute, 2, 500))}
      {rule('sharedWithdrawalNumber')}
      {rule('quickWithdrawal', num('quickWithdrawal.minStakePercent', 'Must bet at least % of last deposit', settings.quickWithdrawal.minStakePercent, 1, 1000))}
      {rule('multiAccount', <>
        {num('multiAccount.maxAccountsPerIp', 'Max new accounts per network', settings.multiAccount.maxAccountsPerIp, 1, 100)}
        {num('multiAccount.windowHours', 'Within hours', settings.multiAccount.windowHours, 1, 720)}
      </>)}
      {rule('promoAbuse')}
      <div className="flex justify-end">
        <button disabled={disabled || pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Save rules'}</button>
      </div>
    </form>
  );
}

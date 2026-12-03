'use client';

import { useActionState } from 'react';
import type { BettingSettings } from '@/lib/api';
import { saveRefundSettingsAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

export function RefundForm({ s, d, disabled }: { s: BettingSettings; d: BettingSettings; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveRefundSettingsAction, {});
  const num = (name: string, label: string, value: number, def: number, props: React.InputHTMLAttributes<HTMLInputElement>, note?: string) => (
    <label className="text-sm font-semibold">
      {label}
      <input name={name} type="number" required defaultValue={value} disabled={disabled} className={inputCls} {...props} />
      <span className="mt-0.5 block text-xs font-normal text-muted">{note ? `${note} · ` : ''}Default {def}</span>
    </label>
  );
  const usd = (c: number) => c / 100;
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      <FormMessages state={state} />
      <label className="col-span-full flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" name="oneLossRefundEnabled" defaultChecked={s.oneLossRefundEnabled} disabled={disabled} className="size-4" /> Pay the one losing match refund
      </label>
      {num('oneLossMinOdds', 'Total odds must be above', s.oneLossMinOddsMilli / 1000, d.oneLossMinOddsMilli / 1000, { min: 2, step: 0.01 })}
      {num('oneLossDivisor', 'Divide the total odds by', s.oneLossDivisorMilli / 1000, d.oneLossDivisorMilli / 1000, { min: 1, step: 0.001 })}
      {num('oneLossMaxRefundUsd', 'Largest refund ($)', usd(s.oneLossMaxRefundCents), usd(d.oneLossMaxRefundCents), { min: 0, step: 0.01 }, '0 = no limit')}
      {num('oneLossMinStakeUsd', 'Only for stakes of at least ($)', usd(s.oneLossMinStakeCents), usd(d.oneLossMinStakeCents), { min: 0, step: 0.01 }, '0 = any stake')}
      <div className="col-span-full">
        <button disabled={disabled || pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {pending ? 'Saving…' : 'Save refund settings'}
        </button>
      </div>
    </form>
  );
}

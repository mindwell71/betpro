'use client';

import { useActionState, useState } from 'react';
import { createPromotionAction, type SimpleState } from '../../actions';
import { DateTimeField, FormMessages, inputCls } from '@/components/form-bits';

type Type = 'deposit' | 'cashback' | 'big_friday' | 'offer';

export function PromotionForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(createPromotionAction, {});
  const [type, setType] = useState<Type>('deposit');
  const [reward, setReward] = useState<'cash' | 'free_bet'>('cash');
  const [mode, setMode] = useState<'fixed' | 'percent'>('fixed');
  const [target, setTarget] = useState<'none' | 'stakes' | 'deposits' | 'tickets'>('stakes');
  const field = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="text-sm font-semibold">
      {label}
      <input name={name} type="number" min={0} step={0.01} required className={inputCls} {...props} />
    </label>
  );
  return (
    <form action={action} key={state.ok ?? 'promo'} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <FormMessages state={state} />
      <label className="text-sm font-semibold">
        Type
        <select name="type" value={type} onChange={(e) => setType(e.target.value as Type)} className={inputCls}>
          <option value="deposit">Deposit bonus</option>
          <option value="cashback">Cashback</option>
          <option value="big_friday">Big Friday</option>
          <option value="offer">Offer players claim</option>
        </select>
      </label>
      <label className="text-sm font-semibold lg:col-span-2">Name (players see it)<input name="name" required minLength={2} maxLength={80} className={inputCls} /></label>
      <label className="text-sm font-semibold">
        Reward paid as
        <select name="reward" value={reward} onChange={(e) => setReward(e.target.value as 'cash' | 'free_bet')} className={inputCls}>
          <option value="cash">Cash to balance</option>
          <option value="free_bet">Free bet</option>
        </select>
      </label>

      {type === 'deposit' && (
        <>
          {field('percent', 'Bonus %', { max: 1000, defaultValue: 100 })}
          {field('maxUsd', 'Maximum bonus $', { min: 0.01, defaultValue: 20 })}
          {field('minUsd', 'Minimum deposit $', { defaultValue: 1 })}
          <label className="flex items-end gap-2 pb-2 text-sm font-semibold"><input type="checkbox" name="firstDepositOnly" defaultChecked /> First deposit only</label>
        </>
      )}
      {type === 'cashback' && (
        <>
          <label className="text-sm font-semibold">
            Every
            <select name="period" defaultValue="weekly" className={inputCls}>
              <option value="weekly">Week (Mon–Sun, paid Monday)</option>
              <option value="daily">Day (paid next day)</option>
            </select>
          </label>
          {field('percent', 'Cashback % of net losses', { max: 100, defaultValue: 10 })}
          {field('minUsd', 'Minimum net loss $', { defaultValue: 5 })}
          {field('maxUsd', 'Maximum cashback $', { min: 0.01, defaultValue: 50 })}
        </>
      )}
      {type === 'big_friday' && (
        <>
          {field('minUsd', 'Minimum Friday stakes $', { min: 0.01, defaultValue: 10 })}
          <label className="text-sm font-semibold">
            Reward
            <select name="mode" value={mode} onChange={(e) => setMode(e.target.value as 'fixed' | 'percent')} className={inputCls}>
              <option value="fixed">Fixed amount</option>
              <option value="percent">% of Friday stakes</option>
            </select>
          </label>
          {mode === 'fixed' ? (
            field('amountUsd', 'Amount $', { min: 0.01, defaultValue: 3 })
          ) : (
            <>
              {field('percent', 'Percent %', { max: 100, defaultValue: 5 })}
              {field('maxUsd', 'Maximum $', { min: 0.01, defaultValue: 10 })}
            </>
          )}
        </>
      )}
      {type === 'offer' && (
        <>
          {field('amountUsd', 'Reward amount $', { min: 0.01, defaultValue: 2 })}
          <label className="text-sm font-semibold">
            Claim target
            <select name="target" value={target} onChange={(e) => setTarget(e.target.value as typeof target)} className={inputCls}>
              <option value="stakes">Bet at least $ (stakes)</option>
              <option value="deposits">Deposit at least $</option>
              <option value="tickets">Place at least N tickets</option>
              <option value="none">No target (anyone can claim)</option>
            </select>
          </label>
          {target !== 'none' &&
            field('targetValue', target === 'tickets' ? 'Target (number of tickets)' : 'Target amount $', target === 'tickets' ? { min: 1, step: 1, defaultValue: 5 } : { min: 0.01, defaultValue: 10 })}
          <DateTimeField name="useBy" label="Unused rewards taken back at" required />
          <p className="text-xs text-muted sm:col-span-2 lg:col-span-4">
            Players see the offer between the start and end time. Bets/deposits made after the start count towards the target. When the target is reached they press Claim. Whatever is still unused at the “taken back at” time is removed automatically.
          </p>
        </>
      )}
      {reward === 'free_bet' && (
        <>
          {field('freeBetMinOdds', 'Free bet minimum odds', { min: 1, step: 0.01, defaultValue: 1.5 })}
          {type !== 'offer' && field('freeBetExpiryDays', 'Free bet expires after (days)', { min: 1, max: 365, step: 1, defaultValue: 7 })}
        </>
      )}
      <DateTimeField name="startsAt" label={type === 'offer' ? 'Claiming starts' : 'Starts (optional)'} required={type === 'offer'} />
      <DateTimeField name="endsAt" label={type === 'offer' ? 'Claiming ends' : 'Ends (optional)'} required={type === 'offer'} />
      <label className="text-sm font-semibold sm:col-span-2">Description (optional)<input name="description" maxLength={300} className={inputCls} /></label>
      <label className="flex items-end gap-2 pb-2 text-sm font-semibold"><input type="checkbox" name="active" defaultChecked /> Active now</label>
      <div className="flex items-end">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Create promotion'}</button>
      </div>
    </form>
  );
}

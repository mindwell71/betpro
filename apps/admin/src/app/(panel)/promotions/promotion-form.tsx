'use client';

import { useActionState, useState } from 'react';
import { DEPOSIT_FREQUENCIES, DEPOSIT_FREQUENCY_LABELS, depositFrequency, type AudienceCondition, type DepositRules } from '@betpro/shared/promotions';
import { createPromotionAction, updatePromotionAction, type SimpleState } from '../../actions';
import { DateTimeField, FormMessages, inputCls } from '@/components/form-bits';
import type { AdminPromotion } from '@/lib/api';
import { AudiencePicker } from './audience-picker';

type Type = 'deposit' | 'cashback' | 'big_friday' | 'offer' | 'promo_code';
type Rules = Record<string, unknown>;

const usd = (c: unknown) => (typeof c === 'number' ? String(c / 100) : undefined);
const pctOf = (b: unknown) => (typeof b === 'number' ? String(b / 100) : undefined);

/**
 * New promotion, or (with `initial`) edit one: same fields, filled in with its current rules.
 * The type of an existing promotion can't change.
 */
export function PromotionForm({ disabled, initial, onDone }: { disabled: boolean; initial?: AdminPromotion; onDone?: () => void }) {
  const rules: Rules = initial?.rules ?? {};
  const initialType: Type = initial ? (initial.code ? 'promo_code' : initial.type) : 'deposit';
  const [state, action, pending] = useActionState<SimpleState, FormData>(async (prev, form) => {
    const r = initial ? await updatePromotionAction(initial.id, prev, form) : await createPromotionAction(prev, form);
    if (r.ok && onDone) onDone();
    return r;
  }, {});
  const [type, setType] = useState<Type>(initialType);
  const [reward, setReward] = useState<'cash' | 'free_bet'>((rules.reward as 'cash' | 'free_bet') ?? 'cash');
  const [mode, setMode] = useState<'fixed' | 'percent'>((rules.mode as 'fixed' | 'percent') ?? 'fixed');
  const [target, setTarget] = useState<'none' | 'stakes' | 'deposits' | 'tickets'>((rules.target as 'none') ?? 'stakes');
  const editing = Boolean(initial);
  // Existing value when editing, else the default for a new promotion.
  const v = (current: string | undefined, fallback: string | number) => (editing ? (current ?? '') : fallback);
  const field = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <label className="text-sm font-semibold">
      {label}
      <input name={name} type="number" min={0} step={0.01} required className={inputCls} {...props} />
      {hint && <span className="mt-0.5 block text-xs font-normal text-muted">{hint}</span>}
    </label>
  );
  const dep = rules as Partial<DepositRules>;
  return (
    <form action={action} key={state.ok ?? 'promo'} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <FormMessages state={state} />
      <label className="text-sm font-semibold">
        Type
        <select name="type" value={type} onChange={(e) => setType(e.target.value as Type)} disabled={editing} className={inputCls}>
          <option value="deposit">Deposit bonus</option>
          <option value="cashback">Cashback</option>
          <option value="big_friday">Big Friday</option>
          <option value="offer">Offer players claim</option>
          <option value="promo_code">Promo code</option>
        </select>
        {editing && <input type="hidden" name="type" value={type} />}
      </label>
      <label className="text-sm font-semibold lg:col-span-2">
        Name (players see it)
        <input name="name" required minLength={2} maxLength={80} defaultValue={initial?.name} placeholder="e.g. Gold deposit bonus" className={inputCls} />
      </label>
      <label className="text-sm font-semibold">
        Reward paid as
        <select name="reward" value={reward} onChange={(e) => setReward(e.target.value as 'cash' | 'free_bet')} className={inputCls}>
          <option value="cash">Bonus (to the Bonus wallet)</option>
          <option value="free_bet">Free bet</option>
        </select>
      </label>

      {type === 'deposit' && (
        <>
          {field('minUsd', 'Deposit from ($)', { defaultValue: v(usd(dep.minDepositCents), 1) })}
          {field('maxDepositUsd', 'Up to ($)', { required: false, defaultValue: editing ? (dep.maxDepositCents ? usd(dep.maxDepositCents) : '') : '' }, 'Empty = no upper limit')}
          {field('percent', 'Bonus (%)', { min: 0.01, max: 1000, defaultValue: v(pctOf(dep.percentBp), 100) })}
          {field('maxUsd', 'Biggest bonus ($)', { defaultValue: v(usd(dep.maxBonusCents), 20) }, '0 = no cap')}
          <label className="text-sm font-semibold">
            How often
            <select name="frequency" defaultValue={editing ? depositFrequency({ frequency: dep.frequency, firstDepositOnly: dep.firstDepositOnly ?? false }) : 'first'} className={inputCls}>
              {DEPOSIT_FREQUENCIES.map((f) => (
                <option key={f} value={f}>{DEPOSIT_FREQUENCY_LABELS[f]}</option>
              ))}
            </select>
          </label>
        </>
      )}
      {type === 'cashback' && (
        <>
          <label className="text-sm font-semibold">
            Every
            <select name="period" defaultValue={(rules.period as string) ?? 'weekly'} className={inputCls}>
              <option value="weekly">Week (Mon–Sun, paid Monday)</option>
              <option value="daily">Day (paid next day)</option>
            </select>
          </label>
          {field('percent', 'Cashback % of net losses', { max: 100, defaultValue: v(pctOf(rules.percentBp), 10) })}
          {field('minUsd', 'Minimum net loss $', { defaultValue: v(usd(rules.minLossCents), 5) })}
          {field('maxUsd', 'Maximum cashback $', { min: 0.01, defaultValue: v(usd(rules.maxCashbackCents), 50) })}
        </>
      )}
      {type === 'big_friday' && (
        <>
          {field('minUsd', 'Minimum Friday stakes $', { min: 0.01, defaultValue: v(usd(rules.minStakeCents), 10) })}
          <label className="text-sm font-semibold">
            Reward
            <select name="mode" value={mode} onChange={(e) => setMode(e.target.value as 'fixed' | 'percent')} className={inputCls}>
              <option value="fixed">Fixed amount</option>
              <option value="percent">% of Friday stakes</option>
            </select>
          </label>
          {mode === 'fixed' ? (
            field('amountUsd', 'Amount $', { min: 0.01, defaultValue: v(usd(rules.amountCents), 3) })
          ) : (
            <>
              {field('percent', 'Percent %', { max: 100, defaultValue: v(pctOf(rules.percentBp), 5) })}
              {field('maxUsd', 'Maximum $', { min: 0.01, defaultValue: v(usd(rules.maxRewardCents), 10) })}
            </>
          )}
        </>
      )}
      {type === 'offer' && (
        <>
          {field('amountUsd', 'Reward amount $', { min: 0.01, defaultValue: v(usd(rules.amountCents), 2) })}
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
            field(
              'targetValue',
              target === 'tickets' ? 'Target (number of tickets)' : 'Target amount $',
              target === 'tickets'
                ? { min: 1, step: 1, defaultValue: v(rules.target === 'tickets' ? String(rules.targetValue) : undefined, 5) }
                : { min: 0.01, defaultValue: v(rules.target === target ? usd(rules.targetValue) : undefined, 10) },
            )}
          <DateTimeField name="useBy" label="Unused rewards taken back at" required defaultIso={rules.useBy as string | undefined} />
          <p className="text-xs text-muted sm:col-span-2 lg:col-span-4">
            Players see the offer between the start and end time. Bets/deposits made after the start count towards the target. When the target is reached they press Claim. Whatever is still unused at the “taken back at” time is removed automatically.
          </p>
        </>
      )}
      {type === 'promo_code' && (
        <>
          <label className="text-sm font-semibold">
            Promo code
            <input name="code" required minLength={3} maxLength={20} pattern="[A-Za-z0-9]{3,20}" defaultValue={initial?.code ?? undefined} placeholder="e.g. WELCOME100" className={`${inputCls} uppercase`} />
          </label>
          {field('amountUsd', 'Reward amount $', { min: 0.01, defaultValue: v(usd(rules.amountCents), 5) })}
          {field('minDepositUsd', 'Minimum deposit $ (0 = none)', { defaultValue: v(rules.target === 'deposits' ? usd(rules.targetValue) : editing ? '0' : undefined, 5) })}
          {field('maxClaims', 'How many players can use it (0 = no limit)', { step: 1, defaultValue: v(rules.maxClaims !== undefined ? String(rules.maxClaims) : undefined, 0) })}
          <DateTimeField name="useBy" label="Unused rewards taken back at" required defaultIso={rules.useBy as string | undefined} />
          <p className="text-xs text-muted sm:col-span-2 lg:col-span-4">
            Players type the code on the Promotions page. Each player can use it once, after depositing at least the minimum since the code started, and only if they match “Who can use it” below. It is not listed on the site: share it yourself (posters, social media, agents).
          </p>
        </>
      )}
      {reward === 'cash' ? (
        field(
          'wagering',
          'Bet through (× bonus)',
          { required: false, max: 50, defaultValue: editing ? (rules.wagering !== undefined ? String(rules.wagering) : '') : type === 'deposit' ? '' : 0 },
          type === 'deposit' ? '0 = withdrawable at once · empty = the default in Settings' : '0 = withdrawable at once',
        )
      ) : (
        <>
          {field('freeBetMinOdds', 'Free bet minimum odds', { min: 1, step: 0.01, defaultValue: v(rules.freeBetMinOddsMilli ? String(Number(rules.freeBetMinOddsMilli) / 1000) : undefined, 1.5) })}
          {type !== 'offer' && type !== 'promo_code' && field('freeBetExpiryDays', 'Free bet expires after (days)', { min: 1, max: 365, step: 1, defaultValue: v(rules.freeBetExpiryDays ? String(rules.freeBetExpiryDays) : undefined, 7) })}
        </>
      )}
      <AudiencePicker key={type} label={type === 'promo_code' ? 'Who can use it' : 'Who can get it'} initial={rules.audience as AudienceCondition[] | undefined} />
      <DateTimeField name="startsAt" label={type === 'offer' || type === 'promo_code' ? (type === 'offer' ? 'Claiming starts' : 'Code works from') : 'Starts (empty = now)'} required={type === 'offer' || type === 'promo_code'} defaultIso={initial?.startsAt ?? undefined} />
      <DateTimeField name="endsAt" label={type === 'offer' || type === 'promo_code' ? (type === 'offer' ? 'Claiming ends' : 'Code works until') : 'Ends (empty = no end)'} required={type === 'offer' || type === 'promo_code'} defaultIso={initial?.endsAt ?? undefined} />
      <label className="text-sm font-semibold sm:col-span-2">Description (optional)<input name="description" maxLength={300} defaultValue={initial?.description ?? undefined} className={inputCls} /></label>
      <label className="text-sm font-semibold sm:col-span-2 lg:col-span-4">
        Terms (optional)
        <textarea name="terms" maxLength={2000} rows={3} defaultValue={(rules.terms as string | undefined) ?? undefined} placeholder="e.g. One bonus per household. Bonus expires after 7 days." className={inputCls} />
        <span className="mt-0.5 block text-xs font-normal text-muted">Shown to players under the promotion, as plain text.</span>
      </label>
      <label className="flex items-end gap-2 pb-2 text-sm font-semibold"><input type="checkbox" name="active" defaultChecked={initial ? initial.active : true} /> Active</label>
      <div className="flex items-end">
        <button disabled={disabled || pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : editing ? 'Save changes' : 'Create promotion'}</button>
      </div>
    </form>
  );
}

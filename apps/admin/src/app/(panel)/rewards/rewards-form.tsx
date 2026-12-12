'use client';

import { useActionState, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { saveRewardsAction, type AgentFormState } from '../../actions';
import { inputCls } from '@/components/form-bits';

export interface RewardSettingsValue {
  vip: { enabled: boolean; reward: 'cash' | 'free_bet'; freeBetMinOddsMilli: number; freeBetExpiryDays: number; levels: { name: string; minWeeklyStakeCents: number; cashbackBp: number; maxCashbackCents: number }[] };
  streak: { enabled: boolean; minStakeCents: number; dayRewardsCents: number[]; freeBetMinOddsMilli: number; freeBetExpiryDays: number };
}

type Row = { name: string; min: string; pct: string; cap: string };
const usd = (c: number) => String(c / 100);
const num = 'w-full rounded-md border border-line bg-white px-2 py-1.5 text-sm tabular-nums';

/** VIP cashback levels by weekly stakes, and daily streak free bets. */
export function RewardsForm({ initial, disabled }: { initial: RewardSettingsValue; disabled: boolean }) {
  const [state, action, pending] = useActionState<AgentFormState, FormData>(saveRewardsAction, {});
  const [rows, setRows] = useState<Row[]>(() => initial.vip.levels.map((l) => ({ name: l.name, min: usd(l.minWeeklyStakeCents), pct: String(l.cashbackBp / 100), cap: usd(l.maxCashbackCents) })));
  const [days, setDays] = useState<string[]>(() => initial.streak.dayRewardsCents.map(usd));
  const set = (i: number, k: keyof Row, v: string) => setRows((r) => r.map((row, j) => (j === i ? { ...row, [k]: v } : row)));
  return (
    <form action={action} className="space-y-6">
      <section className="space-y-3">
        <h2 className="font-bold">VIP cashback (weekly)</h2>
        <p className="text-sm text-muted">Every Monday each player gets cashback on what they staked with their own money last week (Monday to Sunday), at the % of the highest level they reached. Free bets and bonus tickets do not count. Paid once per player per week, automatically.</p>
        <div className="flex flex-wrap items-center gap-4 text-sm font-semibold">
          <label className="flex items-center gap-2"><input type="checkbox" name="vipEnabled" defaultChecked={initial.vip.enabled} disabled={disabled} className="size-4" /> VIP cashback is on</label>
          <label className="flex items-center gap-2">Pay as
            <select name="vipReward" defaultValue={initial.vip.reward} disabled={disabled} className="rounded-md border border-line bg-white px-2 py-1.5 text-sm">
              <option value="cash">Money to main balance</option>
              <option value="free_bet">Free bet</option>
            </select>
          </label>
          <label className="flex items-center gap-2">Free bet min odds <input name="vipMinOdds" type="number" min={1} step={0.01} defaultValue={initial.vip.freeBetMinOddsMilli / 1000} disabled={disabled} className={`${num} !w-20`} /></label>
          <label className="flex items-center gap-2">Free bet valid (days) <input name="vipExpiry" type="number" min={1} max={60} step={1} defaultValue={initial.vip.freeBetExpiryDays} disabled={disabled} className={`${num} !w-16`} /></label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm" aria-label="VIP levels">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="pb-1 pr-2 font-semibold">Level name</th>
                <th className="pb-1 pr-2 font-semibold">Staked per week from ($)</th>
                <th className="pb-1 pr-2 font-semibold">Cashback (%)</th>
                <th className="pb-1 pr-2 font-semibold">Biggest cashback ($, 0 = no cap)</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="py-1 pr-2"><input name="vipName" aria-label={`Level ${i + 1} name`} required maxLength={40} value={r.name} onChange={(e) => set(i, 'name', e.target.value)} disabled={disabled} className={num} /></td>
                  <td className="py-1 pr-2"><input name="vipMin" aria-label={`Level ${i + 1} weekly stake`} type="number" min={0} step={0.01} required value={r.min} onChange={(e) => set(i, 'min', e.target.value)} disabled={disabled} className={num} /></td>
                  <td className="py-1 pr-2"><input name="vipPct" aria-label={`Level ${i + 1} cashback percent`} type="number" min={0} max={20} step={0.01} required value={r.pct} onChange={(e) => set(i, 'pct', e.target.value)} disabled={disabled} className={num} /></td>
                  <td className="py-1 pr-2"><input name="vipCap" aria-label={`Level ${i + 1} biggest cashback`} type="number" min={0} step={0.01} required value={r.cap} onChange={(e) => set(i, 'cap', e.target.value)} disabled={disabled} className={num} /></td>
                  <td className="py-1">
                    {rows.length > 1 && !disabled && (
                      <button type="button" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label={`Remove level ${i + 1}`} className="rounded-md p-1.5 text-muted hover:bg-red-50 hover:text-red-600"><Trash2 className="size-4" aria-hidden /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length < 10 && !disabled && (
          <button type="button" onClick={() => setRows((x) => [...x, { name: `Level ${x.length + 1}`, min: String(Number(x.at(-1)?.min ?? 0) * 2 || 10), pct: x.at(-1)?.pct ?? '1', cap: x.at(-1)?.cap ?? '0' }])} className={`${inputCls} !w-auto inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:bg-brand-50`}>
            <Plus className="size-4" aria-hidden /> Add level
          </button>
        )}
      </section>

      <section className="space-y-3 border-t border-line pt-4">
        <h2 className="font-bold">Daily streak (free bets)</h2>
        <p className="text-sm text-muted">The first ticket of the day with the player’s own money, at least the minimum stake, keeps their streak going. Each day in a row gives that day’s free bet; missing a day starts again at day 1. After the last day, its amount repeats every day. 0 = no free bet that day.</p>
        <div className="flex flex-wrap items-center gap-4 text-sm font-semibold">
          <label className="flex items-center gap-2"><input type="checkbox" name="streakEnabled" defaultChecked={initial.streak.enabled} disabled={disabled} className="size-4" /> Daily streak is on</label>
          <label className="flex items-center gap-2">Minimum stake ($) <input name="streakMinStake" type="number" min={0} step={0.01} defaultValue={initial.streak.minStakeCents / 100} disabled={disabled} className={`${num} !w-20`} /></label>
          <label className="flex items-center gap-2">Free bet min odds <input name="streakMinOdds" type="number" min={1} step={0.01} defaultValue={initial.streak.freeBetMinOddsMilli / 1000} disabled={disabled} className={`${num} !w-20`} /></label>
          <label className="flex items-center gap-2">Free bet valid (days) <input name="streakExpiry" type="number" min={1} max={60} step={1} defaultValue={initial.streak.freeBetExpiryDays} disabled={disabled} className={`${num} !w-16`} /></label>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {days.map((d, i) => (
            <label key={i} className="w-20 text-xs font-semibold text-muted">
              Day {i + 1}{i === days.length - 1 ? '+' : ''} ($)
              <input name="streakDay" type="number" min={0} step={0.01} required value={d} onChange={(e) => setDays((x) => x.map((v, j) => (j === i ? e.target.value : v)))} disabled={disabled} className={num} />
            </label>
          ))}
          {!disabled && days.length < 14 && <button type="button" onClick={() => setDays((x) => [...x, x.at(-1) ?? '0'])} className="rounded-md px-2 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">+ Day</button>}
          {!disabled && days.length > 1 && <button type="button" onClick={() => setDays((x) => x.slice(0, -1))} className="rounded-md px-2 py-1.5 text-sm font-semibold text-muted hover:bg-red-50 hover:text-red-600">− Day</button>}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <button type="submit" disabled={disabled || pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{pending ? 'Saving…' : 'Save rewards'}</button>
        {state.ok && <p role="status" className="text-sm font-semibold text-green-700">{state.ok}</p>}
        {state.error && <p role="alert" className="text-sm font-semibold text-red-600">{state.error}</p>}
      </div>
    </form>
  );
}

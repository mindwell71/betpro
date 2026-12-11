'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { DepositRules } from '@betpro/shared/promotions';
import { inputCls } from '@/components/form-bits';

type Row = { from: string; to: string; pct: string; max: string; count: string; each: string };

const usd = (c: number) => String(c / 100);

/** The rows to start with: the promotion's levels, or its single range as one level. */
function startRows(dep: Partial<DepositRules> | null): Row[] {
  if (!dep) return [{ from: '1', to: '', pct: '100', max: '20', count: '1', each: '1' }];
  if (dep.levels && dep.levels.length > 0) {
    return dep.levels.map((l) => ({
      from: usd(l.fromCents),
      to: l.toCents ? usd(l.toCents) : '',
      pct: l.percentBp ? String(l.percentBp / 100) : '100',
      max: usd(l.maxBonusCents ?? 0),
      count: l.freeBets ? String(l.freeBets) : '1',
      each: l.freeBetCents ? usd(l.freeBetCents) : '1',
    }));
  }
  return [
    {
      from: usd(dep.minDepositCents ?? 0),
      to: dep.maxDepositCents ? usd(dep.maxDepositCents) : '',
      pct: dep.percentBp ? String(dep.percentBp / 100) : '100',
      max: usd(dep.maxBonusCents ?? 0),
      count: '1',
      each: '1',
    },
  ];
}

/**
 * Deposit bonus levels: deposits from $ up to $ get their own percentage and biggest bonus.
 * One row works like a simple deposit bonus. Sent as levelFrom/levelTo/levelPct/levelMax lists.
 */
export function DepositLevels({ initial, freeBet = false }: { initial: Partial<DepositRules> | null; freeBet?: boolean }) {
  const [rows, setRows] = useState<Row[]>(() => startRows(initial));
  const set = (i: number, k: keyof Row, v: string) => setRows((r) => r.map((row, j) => (j === i ? { ...row, [k]: v } : row)));
  const add = () =>
    setRows((r) => {
      const last = r.at(-1);
      // The next level starts one cent above where the last one ends.
      const from = last && last.to ? String(Math.round(Number(last.to) * 100 + 1) / 100) : '';
      return [...r, { from, to: '', pct: '', max: '0', count: '1', each: '' }];
    });
  const num = 'w-full rounded-md border border-line bg-white px-2 py-1.5 text-sm tabular-nums';
  return (
    <fieldset className="sm:col-span-2 lg:col-span-4">
      <legend className="text-sm font-semibold">{freeBet ? 'Free bet levels' : 'Bonus levels'}</legend>
      <p className="mb-2 text-xs text-muted">
        {freeBet
          ? 'Each deposit gets the free-bet tickets of the level it falls in: players choose a free bet on their bet slip and the stake is set for them. '
          : 'Each deposit gets the percentage of the level it falls in. '}
        Leave “Up to” empty on the last level for no upper limit. Deposits outside every level get nothing.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm" aria-label={freeBet ? 'Free bet levels' : 'Bonus levels'}>
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="pb-1 pr-2 font-semibold">Level</th>
              <th className="pb-1 pr-2 font-semibold">Deposit from ($)</th>
              <th className="pb-1 pr-2 font-semibold">Up to ($)</th>
              {freeBet ? (
                <>
                  <th className="pb-1 pr-2 font-semibold">Number of free bets</th>
                  <th className="pb-1 pr-2 font-semibold">Each free bet ($)</th>
                </>
              ) : (
                <>
                  <th className="pb-1 pr-2 font-semibold">Bonus (%)</th>
                  <th className="pb-1 pr-2 font-semibold">Biggest bonus ($, 0 = no cap)</th>
                </>
              )}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <td className="py-1 pr-2 font-bold">{i + 1}</td>
                <td className="py-1 pr-2">
                  <input name="levelFrom" aria-label={`Level ${i + 1} deposit from`} type="number" min={0} step={0.01} required value={row.from} onChange={(e) => set(i, 'from', e.target.value)} className={num} />
                </td>
                <td className="py-1 pr-2">
                  <input name="levelTo" aria-label={`Level ${i + 1} up to`} type="number" min={0} step={0.01} value={row.to} placeholder="No limit" onChange={(e) => set(i, 'to', e.target.value)} className={num} />
                </td>
                {freeBet ? (
                  <>
                    <td className="py-1 pr-2">
                      <input name="levelCount" aria-label={`Level ${i + 1} number of free bets`} type="number" min={1} max={50} step={1} required value={row.count} onChange={(e) => set(i, 'count', e.target.value)} className={num} />
                    </td>
                    <td className="py-1 pr-2">
                      <input name="levelEach" aria-label={`Level ${i + 1} each free bet`} type="number" min={0.01} step={0.01} required value={row.each} onChange={(e) => set(i, 'each', e.target.value)} className={num} />
                    </td>
                  </>
                ) : (
                  <>
                    <td className="py-1 pr-2">
                      <input name="levelPct" aria-label={`Level ${i + 1} bonus percent`} type="number" min={0.01} max={1000} step={0.01} required value={row.pct} onChange={(e) => set(i, 'pct', e.target.value)} className={num} />
                    </td>
                    <td className="py-1 pr-2">
                      <input name="levelMax" aria-label={`Level ${i + 1} biggest bonus`} type="number" min={0} step={0.01} required value={row.max} onChange={(e) => set(i, 'max', e.target.value)} className={num} />
                    </td>
                  </>
                )}
                <td className="py-1">
                  {rows.length > 1 && (
                    <button type="button" onClick={() => setRows((r) => r.filter((_, j) => j !== i))} aria-label={`Remove level ${i + 1}`} className="rounded-md p-1.5 text-muted hover:bg-red-50 hover:text-red-600">
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length < 10 && (
        <button type="button" onClick={add} className={`${inputCls} mt-2 !w-auto inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:bg-brand-50`}>
          <Plus className="size-4" aria-hidden /> Add level
        </button>
      )}
    </fieldset>
  );
}

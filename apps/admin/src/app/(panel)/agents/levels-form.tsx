'use client';

import { useActionState, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { saveAgentLevelsAction, type AgentFormState } from '../../actions';
import { inputCls } from '@/components/form-bits';

export interface AgentLevelsValue {
  enabled: boolean;
  depositedOnly: boolean;
  levels: { minSignups: number; firstDepositRateBp: number; firstDepositCapCents: number; ticketStakeRateBp: number; ticketCapCents: number }[];
}

type Row = { signups: string; fd: string; fdCap: string; tk: string; tkCap: string };
const toRow = (l: AgentLevelsValue['levels'][number]): Row => ({
  signups: String(l.minSignups),
  fd: String(l.firstDepositRateBp / 100),
  fdCap: String(l.firstDepositCapCents / 100),
  tk: String(l.ticketStakeRateBp / 100),
  tkCap: String(l.ticketCapCents / 100),
});

/** Commission levels by sign-ups: agents unlock higher percentages as their sign-ups grow. */
export function AgentLevelsForm({ initial, disabled }: { initial: AgentLevelsValue; disabled: boolean }) {
  const [state, action, pending] = useActionState<AgentFormState, FormData>(saveAgentLevelsAction, {});
  const [rows, setRows] = useState<Row[]>(() => initial.levels.map(toRow));
  const set = (i: number, k: keyof Row, v: string) => setRows((r) => r.map((row, j) => (j === i ? { ...row, [k]: v } : row)));
  const num = 'w-full rounded-md border border-line bg-white px-2 py-1.5 text-sm tabular-nums';
  return (
    <form action={action} className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap gap-4 text-sm font-semibold">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="enabled" defaultChecked={initial.enabled} disabled={disabled} className="size-4" /> Use commission levels for every agent
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="depositedOnly" defaultChecked={initial.depositedOnly} disabled={disabled} className="size-4" /> Count only sign-ups who have deposited
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm" aria-label="Commission levels">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="pb-1 pr-2 font-semibold">Level</th>
              <th className="pb-1 pr-2 font-semibold">From sign-ups</th>
              <th className="pb-1 pr-2 font-semibold">1st deposit (%)</th>
              <th className="pb-1 pr-2 font-semibold">1st deposit max ($)</th>
              <th className="pb-1 pr-2 font-semibold">Each ticket (%)</th>
              <th className="pb-1 pr-2 font-semibold">Each ticket max ($)</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="py-1 pr-2 font-bold">{i + 1}</td>
                <td className="py-1 pr-2">
                  <input name="lvSignups" aria-label={`Level ${i + 1} from sign-ups`} type="number" min={0} step={1} required readOnly={i === 0} value={i === 0 ? '0' : r.signups} onChange={(e) => set(i, 'signups', e.target.value)} disabled={disabled} className={num} />
                </td>
                <td className="py-1 pr-2">
                  <input name="lvFirstPct" aria-label={`Level ${i + 1} first deposit percent`} type="number" min={0} max={100} step={0.01} required value={r.fd} onChange={(e) => set(i, 'fd', e.target.value)} disabled={disabled} className={num} />
                </td>
                <td className="py-1 pr-2">
                  <input name="lvFirstCap" aria-label={`Level ${i + 1} first deposit max`} type="number" min={0} step={0.01} required value={r.fdCap} onChange={(e) => set(i, 'fdCap', e.target.value)} disabled={disabled} className={num} />
                </td>
                <td className="py-1 pr-2">
                  <input name="lvTicketPct" aria-label={`Level ${i + 1} ticket percent`} type="number" min={0} max={100} step={0.01} required value={r.tk} onChange={(e) => set(i, 'tk', e.target.value)} disabled={disabled} className={num} />
                </td>
                <td className="py-1 pr-2">
                  <input name="lvTicketCap" aria-label={`Level ${i + 1} ticket max`} type="number" min={0} step={0.01} required value={r.tkCap} onChange={(e) => set(i, 'tkCap', e.target.value)} disabled={disabled} className={num} />
                </td>
                <td className="py-1">
                  {i > 0 && !disabled && (
                    <button type="button" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label={`Remove level ${i + 1}`} className="rounded-md p-1.5 text-muted hover:bg-red-50 hover:text-red-600">
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {rows.length < 10 && !disabled && (
          <button
            type="button"
            onClick={() => setRows((x) => [...x, { ...(x.at(-1) ?? toRow(initial.levels[0]!)), signups: String(Number(x.at(-1)?.signups ?? 0) + 10) }])}
            className={`${inputCls} !w-auto inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:bg-brand-50`}
          >
            <Plus className="size-4" aria-hidden /> Add level
          </button>
        )}
        <button type="submit" disabled={disabled || pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
          {pending ? 'Saving…' : 'Save levels'}
        </button>
        {state.ok && <p role="status" className="text-sm font-semibold text-green-700">{state.ok}</p>}
        {state.error && <p role="alert" className="text-sm font-semibold text-red-600">{state.error}</p>}
      </div>
    </form>
  );
}

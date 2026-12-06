'use client';

import { useActionState, useState } from 'react';
import { saveStaffResultAction, type SimpleState } from '../../actions';
import { FormMessages } from '@/components/form-bits';

export interface StaffSelection {
  id: number;
  name: string;
  odds: number;
  pendingBets: number;
}

const CHOICES = [
  ['won', 'Won', 'peer-checked:bg-green-600 peer-checked:text-white'],
  ['lost', 'Lost', 'peer-checked:bg-red-600 peer-checked:text-white'],
  ['void', 'Void', 'peer-checked:bg-slate-600 peer-checked:text-white'],
  ['half_won', 'Half won', 'peer-checked:bg-green-500 peer-checked:text-white'],
  ['half_lost', 'Half lost', 'peer-checked:bg-orange-600 peer-checked:text-white'],
] as const;

/** One market: every option is marked Won, Lost, Void, Half won or Half lost (quarter lines), then saved once. */
export function StaffResultForm({ marketId, market, selections, disabled }: { marketId: number; market: string; selections: StaffSelection[]; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveStaffResultAction, {});
  // Kept here so the choices stay marked if saving shows an error (the form itself is reset after each save).
  const [picked, setPicked] = useState<Record<number, string>>({});
  return (
    <form action={action} aria-label={`Result of ${market}`} className="space-y-2">
      <FormMessages state={state} />
      <input type="hidden" name="marketId" value={marketId} />
      <input type="hidden" name="selectionIds" value={selections.map((s) => s.id).join(',')} />
      <ul className="divide-y divide-line rounded-lg border border-line">
        {selections.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <span className="text-sm">
              <span className="font-semibold">{s.name}</span> <span className="tabular-nums text-muted">@ {s.odds.toFixed(2)}</span>
              {s.pendingBets > 0 && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">{s.pendingBets} bet{s.pendingBets === 1 ? '' : 's'}</span>}
            </span>
            <span role="radiogroup" aria-label={s.name} className="flex gap-1">
              {CHOICES.map(([value, label, on]) => (
                <label key={value} className="cursor-pointer">
                  <input
                    type="radio"
                    name={`r_${s.id}`}
                    value={value}
                    checked={picked[s.id] === value}
                    onChange={() => setPicked((p) => ({ ...p, [s.id]: value }))}
                    disabled={disabled}
                    className="peer sr-only"
                    aria-label={`${label}: ${s.name}`}
                  />
                  <span className={`block rounded-md border border-line px-2.5 py-1 text-xs font-semibold ${on}`}>{label}</span>
                </label>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button disabled={disabled || pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Save result'}</button>
        <button name="all" value="void" disabled={disabled || pending} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50" title="Return every stake on this market">
          Void whole market
        </button>
      </div>
    </form>
  );
}

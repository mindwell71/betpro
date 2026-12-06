'use client';

import { useActionState } from 'react';
import { correctSelectionAction, type SimpleState } from '../../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

const RESULTS = [
  ['won', 'Won'],
  ['lost', 'Lost'],
  ['void', 'Void (stake returned)'],
  ['half_won', 'Half won'],
  ['half_lost', 'Half lost'],
] as const;

/** Correct one selection's result with a reason; the ticket is recalculated straight away. */
export function CorrectForm({ ticketId, selectionId, current, disabled }: { ticketId: number; selectionId: number; current: string; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(correctSelectionAction.bind(null, ticketId, selectionId), {});
  return (
    <form action={action} aria-label="Correct this result" className="mt-2 grid gap-2 rounded-lg bg-surface p-2 sm:grid-cols-[10rem_1fr_auto]">
      <FormMessages state={state} />
      <label className="text-xs font-semibold">
        Correct result
        <select name="result" defaultValue={current === 'pending' ? 'won' : current} className={inputCls}>
          {RESULTS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs font-semibold">
        Reason (kept in the history)
        <input name="reason" required minLength={5} maxLength={300} placeholder="e.g. Official score was 2-1, not 1-1" className={inputCls} />
      </label>
      <div className="flex items-end">
        <button disabled={disabled || pending} className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
          {pending ? 'Saving…' : 'Correct'}
        </button>
      </div>
    </form>
  );
}

'use client';

import { useActionState } from 'react';
import { setCompetitionTargetAction, type SimpleState } from '@/app/actions';
import { ActionButton } from '@/components/action-button';
import { FormMessages, inputCls } from '@/components/form-bits';

/** Set or change the "Target to beat" agents see on their leaderboard. */
export function TargetForm({ competitionId, money, unit, target, required }: { competitionId: number; money: boolean; unit: string; target: number | null; required: boolean }) {
  const [state, action] = useActionState<SimpleState, FormData>(setCompetitionTargetAction.bind(null, competitionId, money), {});
  return (
    <form action={action} aria-label="Target to beat" className="flex flex-wrap items-end gap-3">
      <label className="text-sm font-semibold">
        🎯 Target to beat ({money ? '$' : unit}; empty = none)
        <input name="targetToBeat" type="number" min={money ? 0.01 : 1} step={money ? 0.01 : 1} defaultValue={target === null ? '' : money ? (target / 100).toFixed(2) : target} className={`${inputCls} w-40`} />
      </label>
      <label className="flex items-center gap-2 pb-2 text-sm font-semibold">
        <input type="checkbox" name="targetRequired" defaultChecked={required} className="size-4" /> Pay prizes only to agents who reach it
      </label>
      <ActionButton variant="primary">Save target</ActionButton>
      <div className="basis-full">
        <FormMessages state={state} />
      </div>
    </form>
  );
}

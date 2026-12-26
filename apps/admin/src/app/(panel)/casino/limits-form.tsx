'use client';

import { useActionState } from 'react';
import { ActionButton } from '@/components/action-button';
import { FormMessages, inputCls } from '@/components/form-bits';
import { setAviatorMaxBetAction, type LimitState } from './actions';

export function AviatorLimitForm({ maxBetCents, writable }: { maxBetCents: number; writable: boolean }) {
  const [state, action] = useActionState<LimitState, FormData>(setAviatorMaxBetAction, {});
  return (
    <form action={action} aria-label="Aviator maximum bet" className="flex flex-wrap items-end gap-2">
      <label className="text-sm font-semibold">
        Maximum bet on Aviator ($, 0 = no limit)
        <input name="maxBetUsd" defaultValue={(maxBetCents / 100).toFixed(2)} inputMode="decimal" disabled={!writable} className={`${inputCls} w-36`} />
      </label>
      {writable && <ActionButton variant="primary">Save</ActionButton>}
      <div className="basis-full">
        <FormMessages state={state} />
      </div>
    </form>
  );
}

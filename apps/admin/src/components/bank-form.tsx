'use client';

import { useActionState } from 'react';
import { setBankAction, type SimpleState } from '@/app/actions';
import { ActionButton } from '@/components/action-button';
import { FormMessages, inputCls } from '@/components/form-bits';

/** Type the money in the bank now (it becomes the new starting point). */
export function BankForm({ hasBalance }: { hasBalance: boolean }) {
  const [state, action] = useActionState<SimpleState, FormData>(setBankAction, {});
  return (
    <form action={action} aria-label="Total money in the business" className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end">
      <label className="text-sm font-semibold">
        {hasBalance ? 'Correct it: total money in the business now ($)' : 'Total money in the business now ($)'}
        <input name="amountUsd" required inputMode="decimal" placeholder="e.g. 2500.00" className={inputCls} />
      </label>
      <label className="text-sm font-semibold">
        What it includes <span className="font-normal text-muted">(optional)</span>
        <input name="note" maxLength={300} placeholder="e.g. bank + EcoCash + cash on 26 Dec" className={inputCls} />
      </label>
      <ActionButton variant="primary">Start recording from this amount</ActionButton>
      <div className="sm:col-span-3">
        <FormMessages state={state} />
      </div>
    </form>
  );
}

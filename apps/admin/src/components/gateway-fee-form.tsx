'use client';

import { useActionState } from 'react';
import { setGatewayFeeAction, type SimpleState } from '@/app/actions';
import { ActionButton } from '@/components/action-button';
import { FormMessages, inputCls } from '@/components/form-bits';

/** How much the payment gateway keeps from each deposit made through it. */
export function GatewayFeeForm({ percent, since }: { percent: number; since: string }) {
  const [state, action] = useActionState<SimpleState, FormData>(setGatewayFeeAction, {});
  return (
    <form action={action} aria-label="Payment gateway fee" className="flex flex-wrap items-end gap-2">
      <label className="text-sm font-semibold">
        Gateway fee on each deposit (%)
        <input name="percent" defaultValue={percent} inputMode="decimal" required className={`${inputCls} w-28`} />
      </label>
      <label className="text-sm font-semibold">
        Counting from
        <input name="since" type="date" defaultValue={since} required className={`${inputCls} w-44`} />
      </label>
      <ActionButton>Save</ActionButton>
      <div className="basis-full">
        <FormMessages state={state} />
      </div>
    </form>
  );
}

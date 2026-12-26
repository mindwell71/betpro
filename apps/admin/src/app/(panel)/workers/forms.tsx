'use client';

import { useActionState, useState } from 'react';
import { ActionButton } from '@/components/action-button';
import { FormMessages, inputCls } from '@/components/form-bits';
import { addWorkerAction, saveWorkerPlansAction, setWorkerActiveAction, type WorkerState } from './actions';

export interface Tier {
  target: number;
  rewardCents: number;
}
export interface Target {
  id: string;
  metric: 'signups' | 'depositing_signups' | 'deposit_volume';
  minDepositCents: number;
  tiers: Tier[];
}
export type Plans = { till: Target[]; marketing: Target[] };

const METRIC_LABEL: Record<Target['metric'], string> = {
  signups: 'Customers who sign up with their link',
  depositing_signups: 'Customers who sign up and deposit at least…',
  deposit_volume: 'Money deposited by their customers',
};
const LEVELS = 5;
const usd = (c: number) => (c / 100).toFixed(2).replace(/\.00$/, '');

function TargetRows({ position, targets }: { position: 'till' | 'marketing'; targets: Target[] }) {
  const [rows, setRows] = useState<(Target | null)[]>(targets.length ? targets : [null]);
  const [metrics, setMetrics] = useState<string[]>(rows.map((t) => t?.metric ?? 'signups'));
  return (
    <div className="space-y-3">
      {rows.map((t, i) => {
        const metric = metrics[i] ?? 'signups';
        const money = metric === 'deposit_volume';
        return (
          <fieldset key={i} className="rounded-xl border border-line p-3" data-testid={`plan-${position}`}>
            <input type="hidden" name={`${position}_${i}_id`} defaultValue={t?.id ?? ''} />
            <div className="grid gap-2 sm:grid-cols-[1fr_10rem]">
              <label className="text-xs font-semibold">
                Target {i + 1}
                <select
                  name={`${position}_${i}_metric`}
                  value={metric}
                  onChange={(e) => setMetrics((m) => m.map((x, j) => (j === i ? e.target.value : x)))}
                  className={inputCls}
                >
                  {Object.entries(METRIC_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                  <option value="none">Remove this target</option>
                </select>
              </label>
              {metric === 'depositing_signups' && (
                <label className="text-xs font-semibold">
                  Each deposits at least ($)
                  <input name={`${position}_${i}_min`} type="number" min={0} step="0.01" defaultValue={t ? usd(t.minDepositCents) : '5'} className={inputCls} />
                </label>
              )}
            </div>
            {metric !== 'none' && (
              <div className="mt-2 grid grid-cols-[3.5rem_1fr_1fr] items-center gap-x-2 gap-y-1 text-xs">
                <span className="font-semibold text-muted">Level</span>
                <span className="font-semibold text-muted">{money ? 'Deposits reach ($)' : 'Customers reach'}</span>
                <span className="font-semibold text-muted">Pay for the month ($)</span>
                {Array.from({ length: LEVELS }, (_, k) => {
                  const tier = t?.metric === metric ? t.tiers[k] : undefined;
                  return [
                    <span key={`l${k}`} className="font-bold">
                      {k + 1}
                    </span>,
                    <input key={`t${k}`} name={`${position}_${i}_t${k}`} aria-label={`Target ${i + 1} level ${k + 1} goal`} type="number" min={0} step={money ? '0.01' : '1'} defaultValue={tier ? (money ? usd(tier.target) : tier.target) : ''} className={`${inputCls} mt-0`} />,
                    <input key={`r${k}`} name={`${position}_${i}_r${k}`} aria-label={`Target ${i + 1} level ${k + 1} pay`} type="number" min={0} step="0.01" defaultValue={tier ? usd(tier.rewardCents) : ''} className={`${inputCls} mt-0`} />,
                  ];
                })}
              </div>
            )}
          </fieldset>
        );
      })}
      {rows.length < 6 && (
        <button
          type="button"
          onClick={() => {
            setRows((r) => [...r, null]);
            setMetrics((m) => [...m, 'signups']);
          }}
          className="rounded-lg border border-dashed border-line px-3 py-1.5 text-xs font-semibold text-brand-600"
        >
          + Add a target
        </button>
      )}
    </div>
  );
}

export function PlansForm({ plans }: { plans: Plans }) {
  const [state, action] = useActionState<WorkerState, FormData>(saveWorkerPlansAction, {});
  return (
    <form action={action} className="space-y-4" aria-label="Worker targets">
      <div className="grid gap-4 lg:grid-cols-2">
        <section>
          <h3 className="mb-2 font-bold">Till operator</h3>
          <TargetRows position="till" targets={plans.till} />
        </section>
        <section>
          <h3 className="mb-2 font-bold">Marketing</h3>
          <TargetRows position="marketing" targets={plans.marketing} />
        </section>
      </div>
      <p className="text-xs text-muted">Each target pays the highest level reached in the month; leave a level empty to skip it. The pay is locked when the month ends and paid into the worker's balance on Monday at 08:00, automatically.</p>
      <div className="flex items-center gap-3">
        <ActionButton variant="primary">Save targets</ActionButton>
        <FormMessages state={state} />
      </div>
    </form>
  );
}

export function AddWorkerForm() {
  const [state, action] = useActionState<WorkerState, FormData>(addWorkerAction, {});
  return (
    <form action={action} aria-label="Add a worker" className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
      <label className="text-sm font-semibold">
        Player's phone number
        <input name="phone" required inputMode="tel" placeholder="077 123 4567" className={inputCls} />
      </label>
      <label className="text-sm font-semibold">
        Name <span className="font-normal text-muted">(optional)</span>
        <input name="name" maxLength={120} placeholder="Uses their account name" className={inputCls} />
      </label>
      <label className="text-sm font-semibold">
        Job
        <select name="position" className={inputCls} defaultValue="till">
          <option value="till">Till operator</option>
          <option value="marketing">Marketing</option>
        </select>
      </label>
      <ActionButton variant="primary">Add worker</ActionButton>
      <div className="sm:col-span-4">
        <FormMessages state={state} />
      </div>
    </form>
  );
}

export function ActiveToggle({ id, active }: { id: number; active: boolean }) {
  const [state, action] = useActionState<WorkerState, FormData>(setWorkerActiveAction.bind(null, id, !active), {});
  return (
    <form action={action} className="flex items-center gap-2">
      <ActionButton variant={active ? 'danger' : 'primary'}>{active ? 'Pause' : 'Resume'}</ActionButton>
      <FormMessages state={state} />
    </form>
  );
}

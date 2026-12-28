'use client';

import { useActionState } from 'react';
import {
  approvePartnerRequestAction,
  payPartnerWithdrawalAction,
  rejectPartnerWithdrawalAction,
  runPartnerEarningsAction,
  savePartnerPackageAction,
  savePartnerRulesAction,
  type SimpleState,
} from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

export interface PartnerPackage {
  id: number;
  name: string;
  description: string | null;
  investmentCents: number;
  ownershipBp: number;
  capitalReturnable: boolean;
  maxDailyEarningsCents: number | null;
  durationDays: number | null;
  active: boolean;
  sortOrder: number;
}
export interface PartnerRules { earningsWithdrawalsPerMonth: number; capitalLockMonths: number; capitalNoticeDays: number; minWithdrawalCents: number; earningsWithdrawalDay?: number; approverEmail?: string }

const btn = 'rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50';

export function PackageForm({ pkg }: { pkg?: PartnerPackage }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(savePartnerPackageAction.bind(null, pkg?.id ?? null), {});
  return (
    <form action={action} key={pkg ? pkg.id : (state.ok ?? 'new')} data-testid={pkg ? `package-form-${pkg.name}` : 'package-form-new'} className="grid gap-2 rounded-lg border border-line p-3 sm:grid-cols-4 sm:items-end">
      <FormMessages state={state} />
      <label className="text-sm font-semibold">Package name<input name="name" required minLength={2} maxLength={60} defaultValue={pkg?.name} placeholder="e.g. Silver" className={inputCls} /></label>
      <label className="text-sm font-semibold">Investment ($)<input name="investment" type="number" min={1} step={0.01} required defaultValue={pkg ? pkg.investmentCents / 100 : undefined} className={inputCls} /></label>
      <label className="text-sm font-semibold">Share of net profit (%)<input name="ownershipPercent" type="number" min={0.01} max={100} step={0.01} required defaultValue={pkg ? pkg.ownershipBp / 100 : undefined} className={inputCls} /></label>
      <label className="text-sm font-semibold">Earning period (days)<input name="durationDays" type="number" min={1} max={3650} step={1} defaultValue={pkg?.durationDays ?? ''} placeholder="Empty = no end" className={inputCls} /></label>
      <label className="text-sm font-semibold">Capital back?
        <select name="capitalReturnable" defaultValue={pkg && !pkg.capitalReturnable ? 'no' : 'yes'} className={inputCls}>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      </label>
      <label className="text-sm font-semibold">Most earnings per day ($)<input name="maxDailyEarnings" type="number" min={0.01} step={0.01} defaultValue={pkg?.maxDailyEarningsCents != null ? pkg.maxDailyEarningsCents / 100 : ''} placeholder="Empty = no limit" className={inputCls} /></label>
      <label className="text-sm font-semibold">Order on the page<input name="sortOrder" type="number" min={0} max={999} defaultValue={pkg?.sortOrder ?? 0} className={inputCls} /></label>
      <label className="text-sm font-semibold sm:col-span-4">Description (optional)<input name="description" maxLength={500} defaultValue={pkg?.description ?? ''} className={inputCls} /></label>
      <div className="flex items-center gap-3 sm:col-span-4">
        {pkg && <label className="flex items-center gap-1.5 text-sm font-semibold"><input type="checkbox" name="active" defaultChecked={pkg.active} className="size-4" /> Shown on the website</label>}
        <button disabled={pending} className={btn}>{pending ? 'Saving…' : pkg ? 'Save package' : 'Add package'}</button>
      </div>
    </form>
  );
}

export function RulesForm({ rules }: { rules: PartnerRules }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(savePartnerRulesAction, {});
  return (
    <form action={action} className="grid gap-2 sm:grid-cols-4 lg:grid-cols-7 sm:items-end">
      <FormMessages state={state} />
      <label className="text-sm font-semibold">Earnings withdrawals per month<input name="earningsWithdrawalsPerMonth" type="number" min={1} max={31} required defaultValue={rules.earningsWithdrawalsPerMonth} className={inputCls} /></label>
      <label className="text-sm font-semibold">Earnings withdrawal day of the month (0 = any day)<input name="earningsWithdrawalDay" type="number" min={0} max={28} required defaultValue={rules.earningsWithdrawalDay ?? 24} className={inputCls} /></label>
      <label className="text-sm font-semibold">Approves withdrawals (admin email)<input name="approverEmail" type="email" required defaultValue={rules.approverEmail ?? 'betprostar@gmail.com'} className={inputCls} /></label>
      <label className="text-sm font-semibold">Capital locked (months)<input name="capitalLockMonths" type="number" min={0} max={120} required defaultValue={rules.capitalLockMonths} className={inputCls} /></label>
      <label className="text-sm font-semibold">Notice for capital (days)<input name="capitalNoticeDays" type="number" min={0} max={365} required defaultValue={rules.capitalNoticeDays} className={inputCls} /></label>
      <label className="text-sm font-semibold">Smallest withdrawal ($)<input name="minWithdrawal" type="number" min={1} step={0.01} required defaultValue={rules.minWithdrawalCents / 100} className={inputCls} /></label>
      <button disabled={pending} className={btn}>{pending ? 'Saving…' : 'Save rules'}</button>
    </form>
  );
}

export function RunEarnings() {
  const [state, action, pending] = useActionState<SimpleState, FormData>(runPartnerEarningsAction, {});
  return (
    <form action={action} className="space-y-2">
      <FormMessages state={state} />
      <button disabled={pending} className="rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold">{pending ? 'Working…' : 'Work out earnings now'}</button>
    </form>
  );
}

export function RejectForm({ withdrawalId }: { withdrawalId: number }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(rejectPartnerWithdrawalAction.bind(null, withdrawalId), {});
  if (state.ok) return <p role="status" className="text-xs text-green-800">{state.ok}</p>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <FormMessages state={state} />
      <input name="reason" required minLength={3} maxLength={300} placeholder="Reason" aria-label="Reason for rejecting" className="w-40 rounded-lg border border-line px-2 py-1 text-xs" />
      <button disabled={pending} className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700">{pending ? '…' : 'Reject'}</button>
    </form>
  );
}

export function ApproveForm({ enquiryId, investmentCents }: { enquiryId: number; investmentCents: number }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(approvePartnerRequestAction.bind(null, enquiryId), {});
  if (state.ok) return <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{state.ok}</p>;
  return (
    <form action={action} className="grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
      <FormMessages state={state} />
      <label className="text-sm font-semibold">Money received ($)<input name="investment" type="number" min={1} step={0.01} required defaultValue={investmentCents / 100} className={inputCls} /></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirmed" required className="mt-0.5 size-4" /> The agreement is signed and I received this money.</label>
      <button disabled={pending} className={btn}>{pending ? 'Saving…' : 'Approve'}</button>
    </form>
  );
}

/** Mark a partner withdrawal paid (only the approver login may); shows why if refused. */
export function PayForm({ withdrawalId }: { withdrawalId: number }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(payPartnerWithdrawalAction.bind(null, withdrawalId), {});
  if (state.ok) return <p role="status" className="text-xs font-semibold text-green-800">{state.ok}</p>;
  return (
    <form action={action} className="inline-flex flex-col items-end gap-1">
      <button disabled={pending} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Mark paid'}</button>
      {state.error && <span role="alert" className="max-w-[14rem] text-right text-xs text-red-600">{state.error}</span>}
    </form>
  );
}

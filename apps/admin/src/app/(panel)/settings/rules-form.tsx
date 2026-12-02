'use client';

import { useActionState } from 'react';
import { saveRulesAction, type SimpleState } from '../../actions';
import { FormMessages } from '@/components/form-bits';

const PLACEHOLDERS = ['{minStake}', '{maxStake}', '{maxWin}', '{maxSelections}', '{commission}', '{customerShare}', '{postponedHours}', '{liveDelay}', '{goalLock}', '{liveCutoff}', '{cashoutDeduction}', '{refundMinOdds}', '{refundDivisor}', '{refundMinStake}', '{refundMax}', '{bonusMinSelections}', '{bonusMinOdds}', '{bonusMinTotalOdds}', '{bonusMaxWin}', '{bonusExpiryDays}', '{wagering}', '{freeSpinMaxWin}', '{freeSpinExpiryDays}'];

export function RulesForm({ text, isDefault, disabled }: { text: string; isDefault: boolean; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveRulesAction, {});
  return (
    <form action={action} key={state.ok ?? 'rules'} className="grid gap-3">
      <FormMessages state={state} />
      <label className="text-sm font-semibold">
        Betting rules {isDefault && <span className="font-normal text-muted">(standard text)</span>}
        <textarea name="text" defaultValue={text} rows={18} maxLength={20_000} required minLength={20} disabled={disabled} className="mt-1 w-full rounded-lg border border-line px-3 py-2 font-mono text-xs leading-relaxed outline-none focus:border-brand-500" />
      </label>
      <p className="text-xs text-muted">
        These words are replaced with the current settings, so the rules always match: {PLACEHOLDERS.map((p) => <code key={p} className="mr-1 rounded bg-surface px-1">{p}</code>)}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <button name="intent" value="reset" disabled={disabled || pending || isDefault} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Reset to standard text</button>
        <button name="intent" value="save" disabled={disabled || pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Save rules'}</button>
      </div>
    </form>
  );
}

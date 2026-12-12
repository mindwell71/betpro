'use client';

import { useActionState, useState } from 'react';
import { EXPENSE_CATEGORIES, INVESTMENT_CATEGORIES } from '@betpro/shared/finance';
import { addBusinessEntryAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

/** Money the owner puts in, or a business expense. Pick a category or type your own. */
export function EntryForm({ partners }: { partners: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(addBusinessEntryAction, {});
  const [kind, setKind] = useState<'expense' | 'investment' | 'distribution'>('expense');
  const cats = kind === 'expense' ? EXPENSE_CATEGORIES : kind === 'distribution' ? ['Profit share'] : INVESTMENT_CATEGORIES;
  return (
    <form action={action} key={state.ok ?? 'entry'} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <FormMessages state={state} />
      <label className="text-sm font-semibold">
        Type
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as 'expense' | 'investment' | 'distribution')} className={inputCls}>
          <option value="expense">Business expense</option>
          <option value="investment">Money I invest (capital)</option>
          {partners.length > 0 && <option value="distribution">Profit paid to a partner</option>}
        </select>
      </label>
      {partners.length > 0 && kind !== 'expense' && (
        <label className="text-sm font-semibold">
          Partner{kind === 'investment' ? ' (optional)' : ''}
          <select name="partnerId" required={kind === 'distribution'} defaultValue="" className={inputCls}>
            <option value="">{kind === 'investment' ? 'Not a partner / owner' : 'Choose…'}</option>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      <label className="text-sm font-semibold">
        Category
        <input name="category" required minLength={2} maxLength={40} list={`cats-${kind}`} placeholder={cats[0]} className={inputCls} />
        <datalist id={`cats-${kind}`}>
          {cats.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </label>
      <label className="text-sm font-semibold">
        Amount ($)
        <input name="amountUsd" type="number" min={0.01} step={0.01} required className={inputCls} />
      </label>
      <label className="text-sm font-semibold">
        Date
        <input name="occurredOn" type="date" required defaultValue={today()} max={today()} className={inputCls} />
      </label>
      <label className="text-sm font-semibold sm:col-span-2 lg:col-span-4">
        Note (optional)
        <input name="note" maxLength={300} placeholder={kind === 'expense' ? 'e.g. December office rent' : 'e.g. Start-up capital'} className={inputCls} />
      </label>
      <div className="flex items-end">
        <button disabled={pending} className="w-full rounded-lg bg-brand-600 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : 'Add'}</button>
      </div>
    </form>
  );
}

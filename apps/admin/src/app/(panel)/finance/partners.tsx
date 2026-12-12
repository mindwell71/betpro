'use client';

import { useActionState } from 'react';
import { formatUsd } from '@/lib/money';
import { deletePartnerAction, savePartnerAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';
import { DeleteButton } from '@/components/delete-button';

export interface Partner {
  id: number;
  name: string;
  ownershipBp: number;
  note: string | null;
  active: boolean;
  capitalCents: number;
  periodShareCents: number;
  allTimeShareCents: number;
  distributedCents: number;
  owedCents: number;
}

const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

function PartnerForm({ partner }: { partner?: Partner }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(savePartnerAction.bind(null, partner?.id ?? null), {});
  return (
    <form action={action} key={partner ? partner.id : (state.ok ?? 'new')} className="grid gap-2 sm:grid-cols-[1fr_8rem_1fr_auto] sm:items-end">
      <FormMessages state={state} />
      <label className="text-sm font-semibold">Partner name<input name="name" required minLength={2} maxLength={80} defaultValue={partner?.name} className={inputCls} /></label>
      <label className="text-sm font-semibold">Owns (%)<input name="ownershipPercent" type="number" min={0.01} max={100} step={0.01} required defaultValue={partner ? partner.ownershipBp / 100 : undefined} className={inputCls} /></label>
      <label className="text-sm font-semibold">Remarks (optional)<input name="note" maxLength={300} defaultValue={partner?.note ?? ''} placeholder="e.g. Agreement signed 1 March" className={inputCls} /></label>
      <div className="flex items-center gap-3">
        {partner && <label className="flex items-center gap-1.5 text-sm font-semibold"><input type="checkbox" name="active" defaultChecked={partner.active} className="size-4" /> Active</label>}
        <button disabled={pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Saving…' : partner ? 'Save' : 'Add partner'}</button>
      </div>
    </form>
  );
}

/** Owners and partners: ownership %, capital they put in, their share of the net profit, and profit paid out to them. */
export function Partners({ partners }: { partners: Partner[] }) {
  const owned = partners.filter((p) => p.active).reduce((s, p) => s + p.ownershipBp, 0);
  return (
    <div className="space-y-4">
      {partners.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm" aria-label="Partners">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="py-2 pr-3">Partner</th><th className="py-2 pr-3 text-right">Owns</th><th className="py-2 pr-3 text-right">Capital put in</th><th className="py-2 pr-3 text-right">Profit share (period)</th><th className="py-2 pr-3 text-right">Profit share (all time)</th><th className="py-2 pr-3 text-right">Paid out</th><th className="py-2 pr-3 text-right">Still owed</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {partners.map((p) => (
                <tr key={p.id} className={p.active ? '' : 'opacity-50'} data-testid={`partner-${p.name}`}>
                  <td className="py-2 pr-3 font-semibold">{p.name}{!p.active && ' (inactive)'}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{pct(p.ownershipBp)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{formatUsd(p.capitalCents)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{formatUsd(p.periodShareCents)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{formatUsd(p.allTimeShareCents)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{formatUsd(p.distributedCents)}</td>
                  <td className="py-2 pr-3 text-right font-bold tabular-nums" data-testid="partner-owed">{formatUsd(p.owedCents)}</td>
                  <td className="py-2 text-right">
                    <DeleteButton action={deletePartnerAction.bind(null, p.id)} confirm={`Remove ${p.name}? Their entries stay in the books.`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-muted">Active partners own {pct(owned)} together{owned < 10_000 ? `; ${pct(10_000 - owned)} is not assigned` : ''}. Profit share = net profit × ownership; a loss gives no share.</p>
        </div>
      )}
      <details className="rounded-lg border border-line p-3">
        <summary className="cursor-pointer text-sm font-semibold">{partners.length ? 'Add or edit a partner' : 'Add a partner'}</summary>
        <div className="mt-3 space-y-3">
          <PartnerForm />
          {partners.map((p) => <PartnerForm key={p.id} partner={p} />)}
        </div>
      </details>
    </div>
  );
}

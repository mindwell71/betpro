'use client';

import { useActionState, useRef, useState, useTransition } from 'react';
import { bulkBonusAction, bulkPreviewAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls, newRequestId } from '@/components/form-bits';
import { AudiencePicker } from '../promotions/audience-picker';

/**
 * Give every player (or a group) a bonus, or take bonus back. Pressing the main button first
 * counts the players and asks "Are you sure?"; Preview just shows the count without doing anything.
 */
export function BulkBonusForm({ disabled, maxUsd }: { disabled: boolean; maxUsd: number }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(bulkBonusAction, {});
  const [what, setWhat] = useState<'give' | 'take'>('give');
  const [preview, setPreview] = useState<{ ok: boolean; text: string; players: number } | null>(null);
  const [checking, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  const confirmed = useRef(false);
  const [requestId, setRequestId] = useState(newRequestId);
  const [doneFor, setDoneFor] = useState<SimpleState | null>(null);
  // A new request id after every finished grant, so the next one is never mistaken for a repeat.
  if (state !== doneFor && (state.ok || state.error)) {
    setDoneFor(state);
    if (state.ok) setRequestId(newRequestId());
  }
  const check = (then?: (p: { ok: boolean; text: string; players: number }) => void) => {
    if (!form.current?.reportValidity()) return;
    const data = new FormData(form.current);
    start(async () => {
      const p = await bulkPreviewAction(data);
      setPreview(p);
      then?.(p);
    });
  };
  return (
    <form
      ref={form}
      action={action}
      onChange={() => setPreview(null)}
      onSubmit={(e) => {
        if (confirmed.current) {
          confirmed.current = false;
          return;
        }
        e.preventDefault();
        check((p) => {
          if (!p.ok) return;
          if (p.players === 0) return;
          if (!window.confirm(`${p.text}\n\n${what === 'give' ? 'Give this bonus now?' : 'Take this bonus back now?'}`)) return;
          confirmed.current = true;
          form.current?.requestSubmit();
        });
      }}
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
    >
      <FormMessages state={state} />
      <input type="hidden" name="requestId" value={requestId} />
      <label className="text-sm font-semibold">
        What
        <select name="what" value={what} onChange={(e) => setWhat(e.target.value as 'give' | 'take')} className={inputCls}>
          <option value="give">Give a bonus</option>
          <option value="take">Take bonus back</option>
        </select>
      </label>
      <label className="text-sm font-semibold">
        Amount per player ($)
        <input name="amountUsd" type="number" min={0.01} max={maxUsd} step={0.01} required placeholder="5.00" className={inputCls} />
        <span className="mt-0.5 block text-xs font-normal text-muted">Up to ${maxUsd.toFixed(2)}.{what === 'take' ? ' Players with less bonus lose only what they have.' : ''}</span>
      </label>
      <label className="text-sm font-semibold">
        {what === 'give' ? 'Name players see' : 'Reason players see'}
        <input name="name" required minLength={2} maxLength={80} placeholder={what === 'give' ? 'Weekend boost' : 'Bonus correction'} className={inputCls} />
        <span className="mt-0.5 block text-xs font-normal text-muted">In their notification and bonus history.</span>
      </label>
      <input type="hidden" name="wagering" value="0" />
      <label className="text-sm font-semibold lg:col-span-2">
        Message (optional)
        <input name="message" maxLength={300} className={inputCls} />
        <span className="mt-0.5 block text-xs font-normal text-muted">Replaces the default notification text.</span>
      </label>
      <AudiencePicker label="Who" />
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3">
        <button type="button" disabled={checking} onClick={() => check()} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:bg-surface disabled:opacity-50">
          {checking ? 'Checking…' : 'Preview'}
        </button>
        <button disabled={disabled || pending || checking} className={`rounded-lg px-4 py-2 text-sm font-bold text-white disabled:opacity-50 ${what === 'give' ? 'bg-brand-600' : 'bg-red-600'}`}>
          {pending ? 'Working…' : what === 'give' ? 'Give bonus' : 'Take bonus back'}
        </button>
        {preview && (
          <span role="status" className={`text-sm ${preview.ok ? '' : 'font-semibold text-red-700'}`}>
            {preview.text}
            {preview.ok && preview.players === 0 ? ' Nobody to give it to: check Who.' : ''}
          </span>
        )}
      </div>
    </form>
  );
}

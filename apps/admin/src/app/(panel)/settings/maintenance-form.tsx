'use client';

import { useActionState, useEffect, useState } from 'react';
import { saveMaintenanceAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

export interface MaintenanceValue {
  enabled: boolean;
  message: string;
  endsAt: string | null;
  startedAt: string | null;
}

/** "YYYY-MM-DDTHH:mm" in the browser's own time zone, for a datetime-local box. */
const localInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Switch the whole player site to a "back soon" page while you work on it. */
export function MaintenanceForm({ value, disabled }: { value: MaintenanceValue; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveMaintenanceAction, {});
  const [on, setOn] = useState(value.enabled);
  // Filled in after loading: the time box shows the browser's own time zone.
  const [ends, setEnds] = useState('');
  useEffect(() => setEnds(localInput(value.endsAt)), [value.endsAt]);
  return (
    <form
      action={action}
      aria-label="Maintenance mode"
      onSubmit={(e) => {
        if (on && !value.enabled && !window.confirm('Turn on maintenance mode? Players will be shut out of the site (betting, deposits and withdrawals) until you turn it off.')) e.preventDefault();
      }}
      className="space-y-3"
    >
      <FormMessages state={state} />
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" name="enabled" checked={on} onChange={(e) => setOn(e.target.checked)} disabled={disabled} className="size-4" /> Maintenance mode is on
      </label>
      <label className="block text-sm font-semibold">
        Message players see
        <textarea name="message" rows={3} maxLength={500} defaultValue={value.message} disabled={disabled} className={inputCls} />
      </label>
      <label className="block text-sm font-semibold sm:max-w-xs">
        Expected back at (optional)
        <input type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} disabled={disabled || !on} className={inputCls} />
      </label>
      <input type="hidden" name="endsAtIso" value={ends ? new Date(ends).toISOString() : ''} />
      <p className="text-xs text-muted">
        While it is on, players only see a “We’ll be back soon” page and cannot bet, deposit or withdraw. This admin panel, payments already in progress, and settlement of tickets keep working.
        The site does not switch back on by itself: turn this off when you are done.
      </p>
      <button disabled={disabled || pending} className={`rounded-lg px-4 py-2 text-sm font-bold text-white disabled:opacity-50 ${on ? 'bg-red-600 hover:bg-red-700' : 'bg-brand-600 hover:bg-brand-700'}`}>
        {pending ? 'Saving…' : 'Save maintenance mode'}
      </button>
    </form>
  );
}

'use client';

import { useState } from 'react';

export const inputCls = 'mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-brand-500';

/** datetime-local in the admin's own time zone, submitted as an ISO timestamp under `name`. */
export function DateTimeField({ name, label, required, defaultIso }: { name: string; label: string; required?: boolean; defaultIso?: string }) {
  const toLocal = (iso: string) => {
    const d = new Date(iso);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  const [value, setValue] = useState(defaultIso ? toLocal(defaultIso) : '');
  const iso = value ? new Date(value).toISOString() : '';
  return (
    <label className="text-sm font-semibold">
      {label}
      <input type="datetime-local" required={required} value={value} onChange={(e) => setValue(e.target.value)} className={inputCls} />
      <input type="hidden" name={name} value={iso} />
    </label>
  );
}

export function FormMessages({ state }: { state: { error?: string; ok?: string } }) {
  return (
    <>
      {state.error && <p role="alert" className="col-span-full rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state.ok && <p role="status" className="col-span-full rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{state.ok}</p>}
    </>
  );
}

export const newRequestId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

'use client';

import { useActionState, useState } from 'react';
import { broadcastAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';
import { BASE_PATH } from '@/lib/base-path';

export function BroadcastForm({ disabled, pushEnabled }: { disabled: boolean; pushEnabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(broadcastAction, {});
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  return (
    <form
      action={action}
      key={state.ok ?? 'b'}
      onSubmit={(e) => {
        if (!window.confirm('Send this to ALL players now?')) e.preventDefault();
      }}
      className="grid gap-3 lg:grid-cols-[1fr_280px]"
    >
      <div className="grid gap-3">
        <FormMessages state={state} />
        <label className="text-sm font-semibold">Title<input name="title" required minLength={2} maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} /></label>
        <label className="text-sm font-semibold">Message<textarea name="body" required minLength={2} maxLength={500} rows={3} value={body} onChange={(e) => setBody(e.target.value)} className={inputCls} /></label>
        <label className="text-sm font-semibold">Open this page when tapped (optional)<input name="url" placeholder="/promotions" maxLength={200} className={inputCls} /></label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="push" defaultChecked={pushEnabled} disabled={!pushEnabled} className="size-4" /> Also send as a phone/desktop notification
          {!pushEnabled && <span className="font-normal text-muted">(push keys not set on the server)</span>}
        </label>
        <div><button disabled={disabled || pending} className="rounded-lg bg-brand-600 px-5 py-2 text-sm font-bold text-white disabled:opacity-50">{pending ? 'Sending…' : 'Send to all players'}</button></div>
      </div>
      <div aria-label="Preview" className="self-start rounded-2xl bg-navy-900 p-3 text-white">
        <p className="mb-2 text-[11px] uppercase tracking-wide text-white/50">Preview</p>
        <div className="flex gap-2.5 rounded-xl bg-white/10 p-2.5">
          <img src={`${BASE_PATH}/icon.svg`} alt="" className="size-8 rounded-md bg-white p-0.5" />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{title || 'Title'}</p>
            <p className="line-clamp-3 text-xs text-white/80">{body || 'Your message to players'}</p>
          </div>
        </div>
      </div>
    </form>
  );
}

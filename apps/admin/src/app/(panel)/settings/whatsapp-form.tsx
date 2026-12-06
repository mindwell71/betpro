'use client';

import { useActionState } from 'react';
import { saveWhatsappAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

/** The WhatsApp group behind the floating "Join our WhatsApp group" button on the site. */
export function WhatsappForm({ url, disabled }: { url: string | null; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveWhatsappAction, {});
  return (
    <form action={action} aria-label="WhatsApp group" className="space-y-2">
      <FormMessages state={state} />
      <label className="block text-sm font-semibold">
        WhatsApp group invite link
        <input
          name="url"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          defaultValue={url ?? ''}
          disabled={disabled}
          placeholder="https://chat.whatsapp.com/…"
          className={`${inputCls} font-mono`}
        />
      </label>
      <p className="text-xs text-muted">
        In WhatsApp: open the group → group info → <b>Invite via link</b> → copy link, and paste it here. A green “Join our WhatsApp group” button then shows on every page of
        the site; leave the box empty and save to remove it.
      </p>
      <button disabled={disabled || pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
        {pending ? 'Saving…' : 'Save'}
      </button>
    </form>
  );
}

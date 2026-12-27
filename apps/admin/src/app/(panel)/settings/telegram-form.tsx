'use client';

import { useActionState } from 'react';
import { saveTelegramAction, type SimpleState } from '../../actions';
import { FormMessages, inputCls } from '@/components/form-bits';

/** The Telegram group behind the floating "Telegram group" button on the site. */
export function TelegramForm({ url, disabled }: { url: string | null; disabled: boolean }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(saveTelegramAction, {});
  return (
    <form action={action} aria-label="Telegram group" className="space-y-2">
      <FormMessages state={state} />
      <label className="block text-sm font-semibold">
        Telegram group link
        <input
          name="url"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          defaultValue={url ?? ''}
          disabled={disabled}
          placeholder="https://t.me/…"
          className={`${inputCls} font-mono`}
        />
      </label>
      <p className="text-xs text-muted">
        In Telegram: open the group → its name at the top → <b>Invite link</b> (or the public link, e.g. t.me/BetProStar) → copy, and paste it here. A blue
        “Telegram group” button then shows on every page of the site; leave the box empty and save to remove it.
      </p>
      <button disabled={disabled || pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
        {pending ? 'Saving…' : 'Save'}
      </button>
    </form>
  );
}

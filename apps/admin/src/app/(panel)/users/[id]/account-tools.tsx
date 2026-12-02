'use client';

import { useActionState, useState, useTransition } from 'react';
import { Eye } from 'lucide-react';
import { resetPlayerPasswordAction, staffViewAction, updatePlayerProfileAction, type SimpleState } from '../../../actions';

const input = 'mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm';
function Msg({ state }: { state: SimpleState }) {
  if (state.error) return <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>;
  if (state.ok) return <p role="status" className="break-words rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{state.ok}</p>;
  return null;
}

/** Correct the name or the phone number the player logs in with. */
export function ProfileForm({ playerId, fullName, phone }: { playerId: number; fullName: string | null; phone: string }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(updatePlayerProfileAction.bind(null, playerId), {});
  return (
    <form action={action} className="space-y-2">
      <Msg state={state} />
      <label className="block text-sm font-semibold">Full name<input name="fullName" defaultValue={fullName ?? ''} maxLength={100} className={input} /></label>
      <label className="block text-sm font-semibold">
        Phone number (used to log in)
        <input name="phone" defaultValue={phone} maxLength={40} className={`${input} font-mono`} />
      </label>
      <button disabled={pending} className="w-full rounded-lg border border-line py-2 text-sm font-bold hover:bg-surface disabled:opacity-50">{pending ? 'Saving…' : 'Save name and phone'}</button>
    </form>
  );
}

/** New password for a player who forgot theirs, or a temporary one shown once. */
export function PasswordForm({ playerId }: { playerId: number }) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(resetPlayerPasswordAction.bind(null, playerId), {});
  return (
    <form action={action} className="space-y-2" key={state.ok ?? 'pw'}>
      <Msg state={state} />
      <label className="block text-sm font-semibold">
        New password
        <input name="password" type="text" autoComplete="off" spellCheck={false} placeholder="Leave empty for a temporary password" className={`${input} font-mono`} />
      </label>
      <button disabled={pending} className="w-full rounded-lg border border-line py-2 text-sm font-bold hover:bg-surface disabled:opacity-50">{pending ? 'Saving…' : 'Reset password'}</button>
      <p className="text-xs text-muted">At least 8 characters with letters and numbers. The player is signed out on all devices.</p>
    </form>
  );
}

/** Opens the website signed in as this player (look-only, 30 minutes). */
export function StaffViewButton({ playerId }: { playerId: number }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await staffViewAction(playerId);
            if (!r.ok) return setError(r.message);
            window.open(r.url, '_blank', 'noopener');
          })
        }
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-navy-900 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        <Eye className="size-4" aria-hidden /> {pending ? 'Opening…' : 'Log in as this player'}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
      <p className="mt-1 text-xs text-muted">Opens the website as this player for 30 minutes, look-only: no bets, deposits, withdrawals or messages. Recorded in the audit log.</p>
    </div>
  );
}

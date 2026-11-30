'use client';

import { useActionState } from 'react';
import { changePasswordAction, type PasswordState } from '../../actions';

export function PasswordForm() {
  const [state, action, pending] = useActionState<PasswordState, FormData>(changePasswordAction, {});
  const input = 'mt-1 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-brand-500';
  return (
    <form action={action} className="max-w-sm space-y-3">
      {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state.ok && <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">Password changed. Other sessions were signed out.</p>}
      <label className="block text-sm"><span className="font-semibold">Current password</span><input name="currentPassword" type="password" required autoComplete="current-password" className={input} /></label>
      <label className="block text-sm"><span className="font-semibold">New password</span><input name="newPassword" type="password" required minLength={12} autoComplete="new-password" className={input} /></label>
      <label className="block text-sm"><span className="font-semibold">Repeat new password</span><input name="confirmPassword" type="password" required minLength={12} autoComplete="new-password" className={input} /></label>
      <p className="text-xs text-muted">At least 12 characters, with letters and numbers.</p>
      <button disabled={pending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60">{pending ? 'Saving…' : 'Change password'}</button>
    </form>
  );
}

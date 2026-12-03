'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { apiCall, clearSession, getToken, setSession } from '@/lib/auth';

export interface FormState {
  error?: string;
  info?: string;
  values?: Record<string, string>;
}

interface SessionResponse { token: string; expiresAt: string }

const str = (f: FormData, k: string, max = 200) => String(f.get(k) ?? '').slice(0, max);

/** Only allow redirects to paths on this site. */
const safeNext = (v: string) => (/^\/(?!\/)[\w\-/?=&.%]*$/.test(v) ? v : '/');

export async function registerAction(_: FormState, f: FormData): Promise<FormState> {
  const values = { fullName: str(f, 'fullName', 80), country: str(f, 'country', 2), phone: str(f, 'phone', 40) };
  const r = await apiCall<SessionResponse>('/auth/register', {
    method: 'POST',
    body: {
      ...values,
      password: str(f, 'password', 128),
      acceptTerms: f.get('acceptTerms') === 'on',
      referralCode: (await cookies()).get('bp_ref')?.value,
    },
  });
  if (!r.ok) return { error: r.message, values };
  // No SMS code: the account is ready and the player is signed in straight away.
  await setSession(r.data.token, r.data.expiresAt);
  (await cookies()).delete('bp_ref');
  redirect('/account?welcome=1');
}

export async function loginAction(_: FormState, f: FormData): Promise<FormState> {
  const values = { country: str(f, 'country', 2), phone: str(f, 'phone', 40) };
  const r = await apiCall<SessionResponse>('/auth/login', { method: 'POST', body: { ...values, password: str(f, 'password', 128) } });
  if (!r.ok) return { error: r.message, values };
  await setSession(r.data.token, r.data.expiresAt);
  redirect(safeNext(str(f, 'next', 200)));
}

export async function logoutAction() {
  const token = await getToken();
  if (token) await apiCall('/auth/logout', { method: 'POST', token });
  await clearSession();
  redirect('/');
}

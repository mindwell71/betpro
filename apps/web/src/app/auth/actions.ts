'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { apiCall, clearPending, clearSession, getPending, getToken, setPending, setSession } from '@/lib/auth';

export interface FormState {
  error?: string;
  info?: string;
  values?: Record<string, string>;
}

interface PendingResponse { phone?: string; maskedPhone: string; resendAfter: number }
interface SessionResponse { token: string; expiresAt: string }

const str = (f: FormData, k: string, max = 200) => String(f.get(k) ?? '').slice(0, max);

/** Only allow redirects to paths on this site. */
const safeNext = (v: string) => (/^\/(?!\/)[\w\-/?=&.%]*$/.test(v) ? v : '/');

export async function registerAction(_: FormState, f: FormData): Promise<FormState> {
  const values = { fullName: str(f, 'fullName', 80), country: str(f, 'country', 2), phone: str(f, 'phone', 40) };
  const r = await apiCall<PendingResponse & { phone: string }>('/auth/register', {
    method: 'POST',
    body: {
      ...values,
      password: str(f, 'password', 128),
      acceptTerms: f.get('acceptTerms') === 'on',
      referralCode: (await cookies()).get('bp_ref')?.value,
    },
  });
  if (!r.ok) return { error: r.message, values };
  await setPending({ phone: r.data.phone, maskedPhone: r.data.maskedPhone, purpose: 'verify_phone', resendAt: Date.now() + r.data.resendAfter * 1000 });
  redirect('/verify');
}

export async function verifyAction(_: FormState, f: FormData): Promise<FormState> {
  const pending = await getPending('verify_phone');
  if (!pending) redirect('/register');
  const r = await apiCall<SessionResponse>('/auth/verify-phone', { method: 'POST', body: { phone: pending.phone, code: str(f, 'code', 6) } });
  if (!r.ok) return { error: r.message };
  await setSession(r.data.token, r.data.expiresAt);
  await clearPending();
  (await cookies()).delete('bp_ref');
  redirect('/account?welcome=1');
}

export async function resendAction(purpose: 'verify_phone' | 'reset_password'): Promise<FormState> {
  const pending = await getPending(purpose);
  if (!pending) redirect(purpose === 'verify_phone' ? '/register' : '/forgot-password');
  const r = await apiCall<PendingResponse>('/auth/resend-code', { method: 'POST', body: { phone: pending.phone, purpose } });
  if (!r.ok) return { error: r.message };
  await setPending({ ...pending, resendAt: Date.now() + r.data.resendAfter * 1000 });
  return { info: `A new code was sent to ${pending.maskedPhone}.` };
}

export async function loginAction(_: FormState, f: FormData): Promise<FormState> {
  const values = { country: str(f, 'country', 2), phone: str(f, 'phone', 40) };
  const r = await apiCall<SessionResponse>('/auth/login', { method: 'POST', body: { ...values, password: str(f, 'password', 128) } });
  if (!r.ok) {
    if (r.reason === 'unverified' && typeof r.body.phone === 'string') {
      await setPending({
        phone: r.body.phone,
        maskedPhone: String(r.body.maskedPhone ?? r.body.phone),
        purpose: 'verify_phone',
        resendAt: Date.now() + Number(r.body.resendAfter ?? 60) * 1000,
      });
      redirect('/verify');
    }
    return { error: r.message, values };
  }
  await setSession(r.data.token, r.data.expiresAt);
  redirect(safeNext(str(f, 'next', 200)));
}

export async function forgotAction(_: FormState, f: FormData): Promise<FormState> {
  const values = { country: str(f, 'country', 2), phone: str(f, 'phone', 40) };
  const r = await apiCall<PendingResponse & { phone: string }>('/auth/forgot-password', { method: 'POST', body: values });
  if (!r.ok) return { error: r.message, values };
  await setPending({ phone: r.data.phone, maskedPhone: r.data.maskedPhone, purpose: 'reset_password', resendAt: Date.now() + r.data.resendAfter * 1000 });
  redirect('/reset-password');
}

export async function resetAction(_: FormState, f: FormData): Promise<FormState> {
  const pending = await getPending('reset_password');
  if (!pending) redirect('/forgot-password');
  const password = str(f, 'password', 128);
  if (password !== str(f, 'confirm', 128)) return { error: 'The passwords do not match' };
  const r = await apiCall<SessionResponse>('/auth/reset-password', { method: 'POST', body: { phone: pending.phone, code: str(f, 'code', 6), password } });
  if (!r.ok) return { error: r.message };
  await setSession(r.data.token, r.data.expiresAt);
  await clearPending();
  redirect('/account?reset=1');
}

export async function logoutAction() {
  const token = await getToken();
  if (token) await apiCall('/auth/logout', { method: 'POST', token });
  await clearSession();
  redirect('/');
}

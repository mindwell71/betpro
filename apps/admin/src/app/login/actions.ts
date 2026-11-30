'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiRequest, ApiError } from '@/lib/api';
import { setSession } from '@/lib/session';

export type LoginState = { error?: string; email?: string };

const schema = z.object({ email: z.string().trim().email('Enter a valid email').max(254), password: z.string().min(1, 'Enter your password').max(200) });

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = schema.safeParse({ email: form.get('email'), password: form.get('password') });
  const email = String(form.get('email') ?? '').slice(0, 254);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message, email };
  try {
    const res = await apiRequest<{ token: string; expiresAt: string }>('/auth/login', { method: 'POST', body: parsed.data, auth: false });
    await setSession(res.token, new Date(res.expiresAt));
  } catch (err) {
    if (err instanceof ApiError) return { error: err.status === 401 ? err.message : 'Sign-in failed. Please try again.', email };
    return { error: 'The server is not reachable right now.', email };
  }
  redirect('/');
}

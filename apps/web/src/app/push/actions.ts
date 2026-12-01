'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';

export type PushActionResult = { ok: true } | { ok: false; message: string };

export async function subscribePushAction(sub: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }): Promise<PushActionResult> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to turn on notifications.' };
  const body = { endpoint: String(sub.endpoint ?? '').slice(0, 1000), keys: { p256dh: String(sub.keys?.p256dh ?? '').slice(0, 200), auth: String(sub.keys?.auth ?? '').slice(0, 100) } };
  const r = await apiCall('/push/subscribe', { method: 'POST', token, body });
  return r.ok ? { ok: true } : { ok: false, message: r.message };
}

export async function unsubscribePushAction(endpoint: string): Promise<PushActionResult> {
  const token = await getToken();
  if (!token) return { ok: true };
  await apiCall('/push/unsubscribe', { method: 'POST', token, body: { endpoint: String(endpoint).slice(0, 1000) } });
  return { ok: true };
}

export async function markNotificationsReadAction(): Promise<void> {
  const token = await getToken();
  if (!token) return;
  await apiCall('/notifications/read', { method: 'POST', token });
  revalidatePath('/', 'layout');
}

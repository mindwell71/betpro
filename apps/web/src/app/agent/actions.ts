'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { apiCall, getToken } from '@/lib/auth';

export type AgentState = { ok?: string; error?: string };

/** A player asks to become an agent: approved at once, so they go straight to their dashboard. */
export async function applyAgentAction(_prev: AgentState, form: FormData): Promise<AgentState> {
  const token = await getToken();
  if (!token) return { error: 'Log in first.' };
  const body = { displayName: String(form.get('displayName') ?? '').trim().slice(0, 80), message: String(form.get('message') ?? '').trim().slice(0, 500) || undefined };
  const r = await apiCall<{ status: 'pending' | 'approved' | 'rejected' }>('/agent/apply', { method: 'POST', token, body });
  if (!r.ok) return { error: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message };
  revalidatePath('/', 'layout');
  if (r.data.status === 'approved') redirect('/agent?welcome=1');
  return { ok: 'Request sent.' };
}

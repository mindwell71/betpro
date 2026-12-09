'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';

export type AgentState = { ok?: string; error?: string };

/** A player asks to become an agent. */
export async function applyAgentAction(_prev: AgentState, form: FormData): Promise<AgentState> {
  const token = await getToken();
  if (!token) return { error: 'Log in first.' };
  const body = { displayName: String(form.get('displayName') ?? '').trim().slice(0, 80), message: String(form.get('message') ?? '').trim().slice(0, 500) || undefined };
  const r = await apiCall('/agent/apply', { method: 'POST', token, body });
  if (!r.ok) return { error: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message };
  revalidatePath('/agent/apply');
  return { ok: 'Request sent. We will notify you when it is approved.' };
}

/** Moves released commission from the agent account to the main wallet. */
export async function withdrawCommissionAction(_prev: AgentState): Promise<AgentState> {
  const token = await getToken();
  if (!token) return { error: 'Log in first.' };
  const r = await apiCall<{ amountCents: number }>('/agent/account/withdraw', { method: 'POST', token });
  if (!r.ok) return { error: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message };
  revalidatePath('/', 'layout');
  return { ok: `$${(r.data.amountCents / 100).toFixed(2)} moved to your wallet. You can bet with it or withdraw it.` };
}

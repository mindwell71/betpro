'use server';

import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { apiRequest, ApiError } from '@/lib/api';
import { clearSession } from '@/lib/session';

const id = (n: number) => {
  if (!Number.isInteger(n) || n <= 0) throw new Error('Invalid id');
  return n;
};

export async function logoutAction() {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  await clearSession();
  redirect('/login');
}

export async function setFeatured(eventId: number, featured: boolean) {
  await apiRequest(`/events/${id(eventId)}`, { method: 'PATCH', body: { featured: Boolean(featured) } });
  revalidatePath('/matches', 'layout');
}

export async function setMarketOpen(marketId: number, open: boolean) {
  await apiRequest(`/markets/${id(marketId)}`, { method: 'PATCH', body: { open: Boolean(open) } });
  revalidatePath('/matches', 'layout');
}

export async function setSportActive(sportId: number, active: boolean) {
  await apiRequest(`/sports/${id(sportId)}`, { method: 'PATCH', body: { active: Boolean(active) } });
  revalidatePath('/sports');
}

export async function setSportOrder(sportId: number, form: FormData) {
  const sortOrder = Number(form.get('sortOrder'));
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 1000) return;
  await apiRequest(`/sports/${id(sportId)}`, { method: 'PATCH', body: { sortOrder } });
  revalidatePath('/sports');
}

export async function setCompetitionActive(competitionId: number, active: boolean) {
  await apiRequest(`/competitions/${id(competitionId)}`, { method: 'PATCH', body: { active: Boolean(active) } });
  revalidatePath('/competitions');
}

export async function setPlayerStatus(playerId: number, status: 'active' | 'suspended') {
  if (status !== 'active' && status !== 'suspended') throw new Error('Invalid status');
  await apiRequest(`/players/${id(playerId)}`, { method: 'PATCH', body: { status } });
  revalidatePath('/users');
}

export type AgentFormState = { error?: string; ok?: string };

export async function createAgentAction(_prev: AgentFormState, form: FormData): Promise<AgentFormState> {
  const body = {
    phone: String(form.get('phone') ?? '').slice(0, 40),
    displayName: String(form.get('displayName') ?? '').slice(0, 80),
  };
  try {
    const row = await apiRequest<{ code: string }>('/agents', { method: 'POST', body });
    revalidatePath('/agents');
    return { ok: `Agent created. Their link code is ${row.code}.` };
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof ApiError) {
      const issues = (err.body as { issues?: { message: string }[] } | undefined)?.issues;
      return { error: issues?.[0]?.message ?? err.message };
    }
    return { error: 'Could not create the agent' };
  }
}

export async function setAgentStatus(agentId: number, status: 'active' | 'suspended') {
  if (status !== 'active' && status !== 'suspended') throw new Error('Invalid status');
  await apiRequest(`/agents/${id(agentId)}`, { method: 'PATCH', body: { status } });
  revalidatePath('/agents');
}

export async function newAgentLink(agentId: number) {
  await apiRequest(`/agents/${id(agentId)}/new-link`, { method: 'POST' });
  revalidatePath('/agents');
}

export async function setAgentPlan(agentId: number, form: FormData) {
  const num = (k: string) => Math.round(Number(form.get(k)) * 100) / 100;
  const body = {
    firstDepositPercent: num('firstDepositPercent'),
    firstDepositCapUsd: num('firstDepositCapUsd'),
    ticketStakePercent: num('ticketStakePercent'),
    ticketCapUsd: num('ticketCapUsd'),
  };
  if (Object.values(body).some((v) => !Number.isFinite(v) || v < 0)) return;
  await apiRequest(`/agents/${id(agentId)}`, { method: 'PATCH', body });
  revalidatePath('/agents');
}

export type PasswordState = { error?: string; ok?: boolean };

export async function changePasswordAction(_prev: PasswordState, form: FormData): Promise<PasswordState> {
  const currentPassword = String(form.get('currentPassword') ?? '');
  const newPassword = String(form.get('newPassword') ?? '');
  if (newPassword !== String(form.get('confirmPassword') ?? '')) return { error: 'The new passwords do not match' };
  try {
    await apiRequest('/me/password', { method: 'POST', body: { currentPassword, newPassword } });
    return { ok: true };
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof ApiError) {
      const issues = (err.body as { issues?: { message: string }[] } | undefined)?.issues;
      return { error: issues?.[0]?.message ?? err.message };
    }
    return { error: 'Could not change the password' };
  }
}

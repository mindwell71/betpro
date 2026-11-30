'use server';

import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { apiRequest, ApiError } from '@/lib/api';
import { clearSession } from '@/lib/session';
import { formatUsd } from '@/lib/money';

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

export type SimpleState = { error?: string; ok?: string };

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    const issues = (err.body as { issues?: { message: string }[] } | undefined)?.issues;
    return issues?.[0]?.message ?? err.message;
  }
  return fallback;
}

export async function voidTicketAction(ticketId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  try {
    await apiRequest(`/tickets/${id(ticketId)}/void`, { method: 'POST', body: { reason: String(form.get('reason') ?? '').slice(0, 200) } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not void the ticket') };
  }
  revalidatePath('/bets');
  return { ok: 'Ticket voided and stake refunded.' };
}

export async function recordMoneyAction(playerId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const type = String(form.get('type'));
  if (!['deposit', 'credit', 'debit'].includes(type)) return { error: 'Choose a type' };
  try {
    const r = await apiRequest<{ duplicate: boolean; balanceCents: number }>(`/players/${id(playerId)}/wallet`, {
      method: 'POST',
      body: {
        type,
        amountUsd: Math.round(Number(form.get('amountUsd')) * 100) / 100,
        note: String(form.get('note') ?? '').slice(0, 200),
        requestId: String(form.get('requestId') ?? '').slice(0, 64),
      },
    });
    revalidatePath(`/users/${playerId}`);
    return { ok: r.duplicate ? 'Already recorded.' : `Saved. New balance ${formatUsd(r.balanceCents)}.` };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save') };
  }
}

const SYNC_JOBS = ['fixtures', 'odds_near', 'odds_far', 'live_scores', 'live_odds', 'results'] as const;

export async function runSyncAction(job: (typeof SYNC_JOBS)[number]): Promise<void> {
  if (!SYNC_JOBS.includes(job)) return;
  try {
    await apiRequest(`/sync/${job}`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/');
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

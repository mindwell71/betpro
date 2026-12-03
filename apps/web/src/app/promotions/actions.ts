'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';

export type ClaimState = { ok?: string; error?: string };

export async function claimOfferAction(offerId: number, _prev: ClaimState): Promise<ClaimState> {
  const token = await getToken();
  if (!token) return { error: 'Log in to claim this offer.' };
  const r = await apiCall<{ reward: 'cash' | 'free_bet' }>(`/offers/${Math.trunc(offerId)}/claim`, { method: 'POST', token });
  if (!r.ok) return { error: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message };
  revalidatePath('/', 'layout');
  return { ok: r.data.reward === 'cash' ? 'Claimed! The bonus is in your bonus account.' : 'Claimed! Your free bet is ready in the bet slip.' };
}

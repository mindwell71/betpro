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

/** A player types a promo code staff shared with them. */
export async function redeemCodeAction(_prev: ClaimState, form: FormData): Promise<ClaimState> {
  const token = await getToken();
  if (!token) return { error: 'Log in to use a promo code.' };
  const code = String(form.get('code') ?? '').trim().slice(0, 40);
  if (!code) return { error: 'Type your promo code.' };
  const r = await apiCall<{ reward: 'cash' | 'free_bet'; amountCents: number; code: string }>('/offers/redeem-code', { method: 'POST', token, body: { code } });
  if (!r.ok) return { error: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message };
  revalidatePath('/', 'layout');
  const amount = `$${(r.data.amountCents / 100).toFixed(2)}`;
  return { ok: r.data.reward === 'cash' ? `Code ${r.data.code} accepted! ${amount} is in your bonus account.` : `Code ${r.data.code} accepted! Your ${amount} free bet is ready in the bet slip.` };
}

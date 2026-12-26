'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { apiRequest, ApiError } from '@/lib/api';

export type LimitState = { error?: string; ok?: string };

/** The biggest bet allowed on Spribe Aviator (empty or 0 = no limit). */
export async function setAviatorMaxBetAction(_prev: LimitState, form: FormData): Promise<LimitState> {
  const raw = String(form.get('maxBetUsd') ?? '')
    .replace(/[,\s]/g, '')
    .replace(/^\$/, '');
  const usd = raw === '' ? 0 : Number(raw);
  if (!Number.isFinite(usd) || usd < 0 || usd > 1_000_000) return { error: 'Type an amount in dollars, for example 2.00, or 0 for no limit.' };
  const cents = Math.round(usd * 100);
  try {
    await apiRequest('/casino/limits', { method: 'PUT', body: { aviatorMaxBetCents: cents } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: err instanceof ApiError ? err.message : 'Could not save the limit' };
  }
  revalidatePath('/casino');
  return { ok: cents > 0 ? `Saved: Aviator bets above $${(cents / 100).toFixed(2)} are now refused before the round starts.` : 'Saved: no maximum bet on Aviator.' };
}

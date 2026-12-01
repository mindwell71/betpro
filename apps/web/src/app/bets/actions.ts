'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';

export type PlaceResult =
  | { ok: true; ticketId: number; stakeCents: number; potentialPayoutCents: number }
  | { ok: false; message: string; reason?: string; changes?: { selectionId: number; odds: number | null }[]; needsLogin?: boolean };

export async function placeBetAction(input: { selections: { selectionId: number; odds: number }[]; stake: number; clientRequestId: string; freeBetId?: number }): Promise<PlaceResult> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to place a bet.', needsLogin: true };
  const legs = input.selections.slice(0, 50).map((s) => ({ selectionId: Math.trunc(s.selectionId), odds: Number(s.odds) }));
  const r = await apiCall<{ id: number; stakeCents: number; potentialPayoutCents: number }>('/tickets', {
    method: 'POST',
    token,
    body: { selections: legs, stake: Math.round(Number(input.stake) * 100) / 100, acceptHigherOdds: true, clientRequestId: String(input.clientRequestId).slice(0, 64), ...(input.freeBetId ? { freeBetId: Math.trunc(input.freeBetId) } : {}) },
  });
  if (!r.ok) {
    return {
      ok: false,
      message: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message,
      reason: r.reason,
      changes: Array.isArray(r.body.changes) ? (r.body.changes as { selectionId: number; odds: number | null }[]) : undefined,
      needsLogin: r.status === 401,
    };
  }
  revalidatePath('/', 'layout');
  return { ok: true, ticketId: r.data.id, stakeCents: r.data.stakeCents, potentialPayoutCents: r.data.potentialPayoutCents };
}

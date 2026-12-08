'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';

export type PlaceResult =
  | { ok: true; ticketId: number; stakeCents: number; potentialPayoutCents: number }
  | { ok: false; message: string; reason?: string; changes?: { selectionId: number; odds: number | null }[]; comboChanges?: { index: number; odds: number | null }[]; needsLogin?: boolean };

export async function placeBetAction(input: { selections: { selectionId: number; odds: number }[]; combos?: { selectionIds: number[]; odds: number }[]; stake: number; clientRequestId: string; freeBetId?: number; useBonus?: boolean; acceptHigherOdds?: boolean }): Promise<PlaceResult> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to place a bet.', needsLogin: true };
  const legs = input.selections.slice(0, 50).map((s) => ({ selectionId: Math.trunc(s.selectionId), odds: Number(s.odds) }));
  const r = await apiCall<{ id: number; stakeCents: number; potentialPayoutCents: number }>('/tickets', {
    method: 'POST',
    token,
    body: { selections: legs, combos: (input.combos ?? []).slice(0, 20).map((c) => ({ selectionIds: c.selectionIds.slice(0, 3).map((i) => Math.trunc(i)), odds: Number(c.odds) })), stake: Math.round(Number(input.stake) * 100) / 100, acceptHigherOdds: input.acceptHigherOdds !== false, clientRequestId: String(input.clientRequestId).slice(0, 64), ...(input.freeBetId ? { freeBetId: Math.trunc(input.freeBetId) } : {}), ...(input.useBonus && !input.freeBetId ? { useBonus: true } : {}) },
  });
  if (!r.ok) {
    return {
      ok: false,
      message: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message,
      reason: r.reason,
      changes: Array.isArray(r.body.changes) ? (r.body.changes as { selectionId: number; odds: number | null }[]) : undefined,
      comboChanges: Array.isArray(r.body.comboChanges) ? (r.body.comboChanges as { index: number; odds: number | null }[]) : undefined,
      needsLogin: r.status === 401,
    };
  }
  revalidatePath('/', 'layout');
  return { ok: true, ticketId: r.data.id, stakeCents: r.data.stakeCents, potentialPayoutCents: r.data.potentialPayoutCents };
}

export type CashoutResult = { ok: true; amountCents: number } | { ok: false; message: string };

export type CashoutOffer = { available: true; amountCents: number } | { available: false; reason: string };

/** The current cash-out offer for one of the player's tickets (shown in the bet slip right after placing). */
export async function cashoutOfferAction(ticketId: number): Promise<CashoutOffer | null> {
  const token = await getToken();
  if (!token) return null;
  const r = await apiCall<CashoutOffer>(`/tickets/${Math.trunc(ticketId)}/cashout`, { token });
  return r.ok ? r.data : null;
}

/** Accept a cash-out offer; the server re-checks it and never pays more than this amount. */
export async function cashoutAction(ticketId: number, amountCents: number): Promise<CashoutResult> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Your session has ended. Please log in again.' };
  const r = await apiCall<{ amountCents: number }>(`/tickets/${Math.trunc(ticketId)}/cashout`, { method: 'POST', token, body: { amountCents: Math.trunc(amountCents) } });
  revalidatePath('/', 'layout');
  if (!r.ok) return { ok: false, message: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message };
  return { ok: true, amountCents: r.data.amountCents };
}

/** The match's markets and ready-made COMBINED tables (for the COMBINED button). */
export async function matchMarketsAction(matchId: number) {
  const r = await apiCall<import('@betpro/shared').MatchDetail>(`/matches/${Math.trunc(matchId)}`);
  return r.ok ? r.data : null;
}

'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';

export type ZoomBetResult = { ok?: string; error?: string; needsLogin?: boolean };

/** Places a Zoom Football bet from the bet slip. */
export async function placeZoomBetAction(input: { legs: { matchId: number; market: string; pick: string }[]; stakeCents: number; requestId: string; product?: 'zoom' | 'virtual' }): Promise<ZoomBetResult> {
  const token = await getToken();
  if (!token) return { error: 'Log in to place a bet.', needsLogin: true };
  const legs = (Array.isArray(input.legs) ? input.legs : []).slice(0, 30).map((l) => ({ matchId: Math.trunc(Number(l.matchId)), market: String(l.market).slice(0, 12), pick: String(l.pick).slice(0, 8) }));
  const r = await apiCall<{ id: number; potentialPayoutCents: number }>(input.product === 'virtual' ? '/virtual/bets' : '/zoom/bets', {
    method: 'POST',
    token,
    body: { legs, stakeCents: Math.round(Number(input.stakeCents)), clientRequestId: String(input.requestId).slice(0, 64) },
  });
  if (!r.ok) return { error: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message, needsLogin: r.status === 401 };
  revalidatePath('/', 'layout');
  return { ok: `Bet #${r.data.id} placed. Possible win $${(r.data.potentialPayoutCents / 100).toFixed(2)}.` };
}

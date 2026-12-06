'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';

/** Removes a settled ticket from My bets (it stays in every record). */
export async function deleteTicketAction(ticketId: number): Promise<{ ok?: boolean; error?: string }> {
  const token = await getToken();
  if (!token) return { error: 'Your session has ended. Please log in again.' };
  const r = await apiCall(`/tickets/${Math.trunc(ticketId)}/delete`, { method: 'POST', token });
  if (!r.ok) return { error: r.message };
  revalidatePath('/my-bets');
  return { ok: true };
}

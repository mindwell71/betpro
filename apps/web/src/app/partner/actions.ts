'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';

export type PartnerWithdrawState = { ok?: string; error?: string };

export async function partnerWithdrawAction(_prev: PartnerWithdrawState, form: FormData): Promise<PartnerWithdrawState> {
  const kind = form.get('kind') === 'capital' ? 'capital' : 'earnings';
  const dollars = Number(String(form.get('amount') ?? '').trim());
  if (!Number.isFinite(dollars) || dollars <= 0) return { error: 'Enter an amount' };
  const r = await apiCall<{ payableOn: string }>('/partner/withdrawals', {
    method: 'POST',
    body: { kind, amountCents: Math.round(dollars * 100), note: String(form.get('note') ?? '').trim().slice(0, 300) || undefined },
    token: await getToken(),
  });
  if (!r.ok) return { error: r.message };
  revalidatePath('/partner');
  return { ok: kind === 'capital' ? `Request sent. Your invested money can be paid from ${r.data.payableOn}.` : 'Request sent. The owner will pay you and mark it paid.' };
}

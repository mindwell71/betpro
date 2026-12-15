'use server';

import { apiCall } from '@/lib/auth';

export type PartnerFormState = { ok?: boolean; error?: string; values?: Record<string, string> };

export async function submitPartnerEnquiryAction(_prev: PartnerFormState, form: FormData): Promise<PartnerFormState> {
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const values = { fullName: text('fullName'), phone: text('phone'), email: text('email'), kind: text('kind'), message: text('message') };
  if (form.get('confirm') !== 'on') return { error: 'Please confirm that you have read the note above.', values };
  const r = await apiCall<{ id: number }>('/partner-enquiries', {
    method: 'POST',
    body: values,
  });
  return r.ok ? { ok: true } : { error: r.message, values };
}

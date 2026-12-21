'use server';

import { apiCall, getToken } from '@/lib/auth';

export type PartnerFormState = { ok?: boolean; error?: string; values?: Record<string, string> };

export async function submitPartnerEnquiryAction(_prev: PartnerFormState, form: FormData): Promise<PartnerFormState> {
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const values = { fullName: text('fullName'), phone: text('phone'), email: text('email'), kind: text('kind'), message: text('message') };
  if (form.get('confirm') !== 'on') return { error: 'Please confirm that you have read the note above.', values };
  const packageId = Number(form.get('packageId') ?? 0);
  const r = await apiCall<{ id: number }>('/partner-enquiries', {
    method: 'POST',
    body: { ...values, packageId: packageId > 0 ? packageId : undefined },
    token: await getToken(),
  });
  return r.ok ? { ok: true } : { error: r.message, values };
}

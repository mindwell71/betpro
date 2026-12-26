'use server';

import { redirect } from 'next/navigation';
import { apiCall, getToken } from '@/lib/auth';

export type CareerFormState = { ok?: boolean; error?: string; values?: Record<string, string> };

export async function applyForWorkAction(_prev: CareerFormState, form: FormData): Promise<CareerFormState> {
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const keys = ['position', 'fullName', 'email', 'province', 'country', 'town', 'salaryBand', 'experienceLevel', 'experience', 'knowsUs', 'whatsappChannels', 'whatsappFollowers', 'supportPlan'];
  const values = Object.fromEntries(keys.map((k) => [k, text(k)]));
  if (form.get('confirm') !== 'on') return { error: 'Confirm that your details and documents are true.', values };
  const fileIds = form.getAll('fileId').map(String).filter(Boolean);
  const r = await apiCall<{ id: number; worker?: boolean }>('/jobs/apply', {
    method: 'POST',
    token: await getToken(),
    body: {
      ...values,
      whatsappChannels: Number(values.whatsappChannels || 0),
      whatsappFollowers: values.whatsappFollowers ? Number(values.whatsappFollowers) : undefined,
      fileIds,
      confirm: true,
    },
  });
  // Till operators and marketing workers start at once: straight to their dashboard.
  if (r.ok && r.data.worker) redirect('/worker?welcome=1');
  return r.ok ? { ok: true } : { error: r.message, values };
}

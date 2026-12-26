'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { STAFF_SECTIONS } from '@betpro/shared';
import { apiRequest, ApiError } from '@/lib/api';

export type JobState = { error?: string; ok?: string; password?: string; email?: string };

const id = (n: number) => String(Math.trunc(Number(n)));
const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();
function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return (err.body as { issues?: { message: string }[] } | undefined)?.issues?.[0]?.message ?? err.message;
  return fallback;
}
/** The section → view/manage choices from a permissions picker. */
function permsFrom(form: FormData) {
  const out: Record<string, 'view' | 'manage'> = {};
  for (const s of STAFF_SECTIONS) {
    const v = form.get(`perm_${s.key}`);
    if (v === 'view' || v === 'manage') out[s.key] = v;
  }
  return out;
}

export async function setJobStatusAction(appId: number, status: 'new' | 'shortlisted' | 'rejected', _prev: JobState, form: FormData): Promise<JobState> {
  try {
    await apiRequest(`/jobs/${id(appId)}/status`, { method: 'POST', body: { status, reason: text(form, 'reason') || undefined } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not change the application') };
  }
  revalidatePath('/careers');
  revalidatePath(`/careers/${id(appId)}`);
  return { ok: status === 'rejected' ? 'Rejected. The applicant was told why.' : status === 'shortlisted' ? 'Shortlisted. The applicant was told.' : 'Moved back to New.' };
}

export async function saveJobNoteAction(appId: number, _prev: JobState, form: FormData): Promise<JobState> {
  try {
    await apiRequest(`/jobs/${id(appId)}/note`, { method: 'POST', body: { note: text(form, 'note') } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the note') };
  }
  revalidatePath(`/careers/${id(appId)}`);
  return { ok: 'Note saved.' };
}

export async function approveJobAction(appId: number, _prev: JobState, form: FormData): Promise<JobState> {
  const permissions = permsFrom(form);
  if (Object.keys(permissions).length === 0) return { error: 'Give the new staff member at least one section.' };
  let r: { email: string; temporaryPassword: string | null };
  try {
    r = await apiRequest(`/jobs/${id(appId)}/approve`, {
      method: 'POST',
      body: { email: text(form, 'email'), fullName: text(form, 'fullName'), permissions, password: text(form, 'password') || undefined },
    });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not approve the application') };
  }
  revalidatePath('/careers');
  revalidatePath('/staff');
  return { ok: 'Approved: the staff login is ready.', email: r.email, password: r.temporaryPassword ?? undefined };
}

export async function approveWorkerAction(appId: number, _prev: JobState, _form: FormData): Promise<JobState> {
  try {
    await apiRequest(`/jobs/${id(appId)}/approve-worker`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not approve the application') };
  }
  revalidatePath('/careers');
  revalidatePath(`/careers/${id(appId)}`);
  revalidatePath('/workers');
  return { ok: 'Approved: they are now a worker, with their own link and monthly targets.' };
}

export async function createStaffAction(_prev: JobState, form: FormData): Promise<JobState> {
  const role = text(form, 'role') || 'staff';
  let r: { email: string; temporaryPassword: string | null };
  try {
    r = await apiRequest('/staff', {
      method: 'POST',
      body: { email: text(form, 'email'), fullName: text(form, 'fullName'), role, permissions: role === 'staff' ? permsFrom(form) : {}, password: text(form, 'password') || undefined },
    });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not create the login') };
  }
  revalidatePath('/staff');
  return { ok: 'Login created.', email: r.email, password: r.temporaryPassword ?? undefined };
}

export async function updateStaffAction(staffId: number, _prev: JobState, form: FormData): Promise<JobState> {
  const role = text(form, 'role') || 'staff';
  try {
    await apiRequest(`/staff/${id(staffId)}`, { method: 'PATCH', body: { role, permissions: permsFrom(form), fullName: text(form, 'fullName') || undefined } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save') };
  }
  revalidatePath('/staff');
  return { ok: 'Saved. The new access applies at once.' };
}

export async function setStaffActiveAction(staffId: number, active: boolean, _prev: JobState, _form: FormData): Promise<JobState> {
  try {
    await apiRequest(`/staff/${id(staffId)}`, { method: 'PATCH', body: { active } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not change the login') };
  }
  revalidatePath('/staff');
  return { ok: active ? 'Login unblocked.' : 'Login blocked and signed out.' };
}

export async function resetStaffPasswordAction(staffId: number, _prev: JobState, _form: FormData): Promise<JobState> {
  let r: { temporaryPassword: string | null };
  try {
    r = await apiRequest(`/staff/${id(staffId)}/password`, { method: 'POST', body: {} });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not reset the password') };
  }
  return { ok: 'New password made. Give it to the staff member privately; they should change it in My account.', password: r.temporaryPassword ?? undefined };
}

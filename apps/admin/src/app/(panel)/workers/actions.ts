'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { apiRequest, ApiError } from '@/lib/api';

export type WorkerState = { error?: string; ok?: string };
const POSITIONS = ['till', 'marketing'] as const;
const METRICS = ['signups', 'depositing_signups', 'deposit_volume'] as const;
const MAX_TARGETS = 6;
const MAX_LEVELS = 5;

function message(err: unknown, fallback: string) {
  if (err instanceof ApiError) return (err.body as { issues?: { message: string }[] } | undefined)?.issues?.[0]?.message ?? err.message;
  return fallback;
}
const cents = (v: string) => Math.round(Number(v) * 100);

export async function addWorkerAction(_prev: WorkerState, form: FormData): Promise<WorkerState> {
  const get = (k: string) => String(form.get(k) ?? '').trim();
  let r: { phone: string; name: string; position: string };
  try {
    r = await apiRequest('/workers', { method: 'POST', body: { phone: get('phone'), position: get('position'), name: get('name') || undefined } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: message(err, 'Could not add the worker') };
  }
  revalidatePath('/workers');
  return { ok: `${r.name} (${r.phone}) is now a ${r.position === 'till' ? 'till operator' : 'marketing worker'}. Their link and targets are on their Worker dashboard.` };
}

/** Reads the targets editor: `${position}_${i}_metric`, `_min`, `_id`, and per level `_t${k}` / `_r${k}`. */
export async function saveWorkerPlansAction(_prev: WorkerState, form: FormData): Promise<WorkerState> {
  const get = (k: string) => String(form.get(k) ?? '').trim();
  const plans: Record<string, unknown[]> = {};
  for (const p of POSITIONS) {
    const list = [];
    for (let i = 0; i < MAX_TARGETS; i++) {
      const metric = get(`${p}_${i}_metric`);
      if (!(METRICS as readonly string[]).includes(metric)) continue;
      const money = metric === 'deposit_volume';
      const tiers = [];
      for (let k = 0; k < MAX_LEVELS; k++) {
        const t = get(`${p}_${i}_t${k}`);
        const r = get(`${p}_${i}_r${k}`);
        if (!t && !r) continue;
        const target = money ? cents(t) : Math.round(Number(t));
        const rewardCents = cents(r);
        if (!Number.isFinite(target) || target < 1 || !Number.isFinite(rewardCents) || rewardCents < 0) return { error: `Check the levels of target ${i + 1} (${p === 'till' ? 'Till operator' : 'Marketing'}): each needs a goal above 0 and a pay of $0 or more.` };
        tiers.push({ target, rewardCents });
      }
      if (tiers.length === 0) return { error: `Target ${i + 1} (${p === 'till' ? 'Till operator' : 'Marketing'}) needs at least one level.` };
      list.push({ id: get(`${p}_${i}_id`) || `${p}-${metric.replace(/_/g, '-')}-${i + 1}`, metric, minDepositCents: metric === 'depositing_signups' ? Math.max(0, cents(get(`${p}_${i}_min`) || '0')) : 0, tiers });
    }
    plans[p] = list;
  }
  try {
    await apiRequest('/workers/plans', { method: 'PUT', body: plans });
  } catch (err) {
    unstable_rethrow(err);
    return { error: message(err, 'Could not save the targets') };
  }
  revalidatePath('/workers');
  return { ok: 'Saved. The new targets count from now for every worker.' };
}

export async function setWorkerActiveAction(workerId: number, active: boolean, _prev: WorkerState, _form: FormData): Promise<WorkerState> {
  try {
    await apiRequest(`/workers/${Math.trunc(workerId)}/active`, { method: 'POST', body: { active } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: message(err, 'Could not change the worker') };
  }
  revalidatePath('/workers');
  return { ok: active ? 'Worker resumed.' : 'Worker paused: their link stops counting new customers.' };
}

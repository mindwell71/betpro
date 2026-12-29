'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { apiRequest, ApiError, type IntegrationsResponse } from '@/lib/api';
import { clearSession } from '@/lib/session';
import { formatUsd } from '@/lib/money';

const id = (n: number) => {
  if (!Number.isInteger(n) || n <= 0) throw new Error('Invalid id');
  return n;
};

export async function logoutAction() {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  await clearSession();
  redirect('/login');
}

export async function setFeatured(eventId: number, featured: boolean) {
  await apiRequest(`/events/${id(eventId)}`, { method: 'PATCH', body: { featured: Boolean(featured) } });
  revalidatePath('/matches', 'layout');
}

export async function setMarketOpen(marketId: number, open: boolean) {
  await apiRequest(`/markets/${id(marketId)}`, { method: 'PATCH', body: { open: Boolean(open) } });
  revalidatePath('/matches', 'layout');
}

export async function setSportActive(sportId: number, active: boolean) {
  await apiRequest(`/sports/${id(sportId)}`, { method: 'PATCH', body: { active: Boolean(active) } });
  revalidatePath('/sports');
}

export async function setSportOrder(sportId: number, form: FormData) {
  const sortOrder = Number(form.get('sortOrder'));
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 1000) return;
  await apiRequest(`/sports/${id(sportId)}`, { method: 'PATCH', body: { sortOrder } });
  revalidatePath('/sports');
}

export async function setCompetitionActive(competitionId: number, active: boolean) {
  await apiRequest(`/competitions/${id(competitionId)}`, { method: 'PATCH', body: { active: Boolean(active) } });
  revalidatePath('/competitions');
}

/** Top league on/off: its matches show in "Top matches" on the home page. */
export async function setCompetitionTop(competitionId: number, top: boolean) {
  await apiRequest(`/competitions/${id(competitionId)}`, { method: 'PATCH', body: { top: Boolean(top) } });
  revalidatePath('/competitions');
}

/** Order of top leagues (1 = first). */
export async function setCompetitionTopOrder(competitionId: number, form: FormData) {
  const n = Math.round(Number(form.get('topOrder')));
  if (!Number.isFinite(n) || n < 0 || n > 999) throw new Error('Order must be 0–999');
  await apiRequest(`/competitions/${id(competitionId)}`, { method: 'PATCH', body: { topOrder: n } });
  revalidatePath('/competitions');
}

export async function setPlayerStatus(playerId: number, status: 'active' | 'suspended') {
  if (status !== 'active' && status !== 'suspended') throw new Error('Invalid status');
  await apiRequest(`/players/${id(playerId)}`, { method: 'PATCH', body: { status } });
  revalidatePath('/users');
}

export type AgentFormState = { error?: string; ok?: string };

export async function createAgentAction(_prev: AgentFormState, form: FormData): Promise<AgentFormState> {
  const body = {
    phone: String(form.get('phone') ?? '').slice(0, 40),
    displayName: String(form.get('displayName') ?? '').slice(0, 80),
  };
  try {
    const row = await apiRequest<{ code: string }>('/agents', { method: 'POST', body });
    revalidatePath('/agents');
    return { ok: `Agent created. Their link code is ${row.code}.` };
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof ApiError) {
      const issues = (err.body as { issues?: { message: string }[] } | undefined)?.issues;
      return { error: issues?.[0]?.message ?? err.message };
    }
    return { error: 'Could not create the agent' };
  }
}

export async function setAgentStatus(agentId: number, status: 'active' | 'suspended') {
  if (status !== 'active' && status !== 'suspended') throw new Error('Invalid status');
  await apiRequest(`/agents/${id(agentId)}`, { method: 'PATCH', body: { status } });
  revalidatePath('/agents');
}

export async function newAgentLink(agentId: number) {
  await apiRequest(`/agents/${id(agentId)}/new-link`, { method: 'POST' });
  revalidatePath('/agents');
}

/** Commission levels by sign-ups (Agents page). */
export async function saveAgentLevelsAction(_prev: AgentFormState, form: FormData): Promise<AgentFormState> {
  const n = (v: FormDataEntryValue | undefined) => Math.round(Number(v ?? 0) * 100) / 100;
  const signups = form.getAll('lvSignups');
  const fd = form.getAll('lvFirstPct');
  const fdCap = form.getAll('lvFirstCap');
  const tk = form.getAll('lvTicketPct');
  const tkCap = form.getAll('lvTicketCap');
  const body = {
    enabled: form.get('enabled') === 'on',
    depositedOnly: form.get('depositedOnly') === 'on',
    levels: signups.map((s, i) => ({
      minSignups: Math.round(Number(s)),
      firstDepositPercent: n(fd[i]),
      firstDepositCapUsd: n(fdCap[i]),
      ticketStakePercent: n(tk[i]),
      ticketCapUsd: n(tkCap[i]),
    })),
  };
  try {
    await apiRequest('/agents/levels', { method: 'PATCH', body });
    revalidatePath('/agents');
    return { ok: body.enabled ? 'Saved. Agents now earn the level their sign-ups unlock.' : 'Saved. Levels are off: agents earn their own plan.' };
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof ApiError) {
      const issues = (err.body as { issues?: { message: string }[] } | undefined)?.issues;
      return { error: issues?.[0]?.message ?? err.message };
    }
    return { error: 'Could not save the levels' };
  }
}

export async function setAgentPlan(agentId: number, form: FormData) {
  const num = (k: string) => Math.round(Number(form.get(k)) * 100) / 100;
  const body = {
    firstDepositPercent: num('firstDepositPercent'),
    firstDepositCapUsd: num('firstDepositCapUsd'),
    ticketStakePercent: num('ticketStakePercent'),
    ticketCapUsd: num('ticketCapUsd'),
  };
  if (Object.values(body).some((v) => !Number.isFinite(v) || v < 0)) return;
  await apiRequest(`/agents/${id(agentId)}`, { method: 'PATCH', body });
  revalidatePath('/agents');
}

export type SimpleState = { error?: string; ok?: string };

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    const issues = (err.body as { issues?: { message: string }[] } | undefined)?.issues;
    return issues?.[0]?.message ?? err.message;
  }
  return fallback;
}

export async function voidTicketAction(ticketId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  try {
    await apiRequest(`/tickets/${id(ticketId)}/void`, { method: 'POST', body: { reason: String(form.get('reason') ?? '').slice(0, 200) } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not void the ticket') };
  }
  revalidatePath('/bets');
  return { ok: 'Ticket voided and stake refunded.' };
}

/** Staff correct the result of one selection (with a reason); the ticket is recalculated by the API. */
export async function correctSelectionAction(ticketId: number, ticketSelectionId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const result = String(form.get('result') ?? '');
  if (!['won', 'lost', 'void', 'half_won', 'half_lost'].includes(result)) return { error: 'Choose the correct result' };
  const reason = String(form.get('reason') ?? '').trim().slice(0, 300);
  if (reason.length < 5) return { error: 'Say why (at least 5 characters)' };
  try {
    const r = await apiRequest<{ changed: boolean; status: string; manualBonusCheck?: boolean }>(`/tickets/selections/${id(ticketSelectionId)}/correct`, { method: 'POST', body: { result, reason } });
    revalidatePath(`/bets/${id(ticketId)}`);
    revalidatePath('/bets');
    if (!r.changed) return { ok: 'That is already the result: nothing changed.' };
    return { ok: `Corrected. The ticket is now ${r.status}.${r.manualBonusCheck ? ' Bonus ticket: check the bonus account by hand.' : ''}` };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not correct the result') };
  }
}

/** Owner only: delete a player (typed DELETE + reason). */
export async function deletePlayerAction(playerId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const confirm = String(form.get('confirm') ?? '').trim();
  if (confirm !== 'DELETE') return { error: 'Type DELETE (in capitals) to confirm' };
  const reason = String(form.get('reason') ?? '').trim().slice(0, 200);
  try {
    await apiRequest(`/players/${id(playerId)}/delete`, { method: 'POST', body: { confirm, reason } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not delete the player') };
  }
  revalidatePath('/users');
  redirect('/users?deleted=1');
}

/** The Telegram group link for the site's floating button (empty = remove the button). */
export async function saveTelegramAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const url = String(form.get('url') ?? '').trim().slice(0, 200);
  try {
    await apiRequest('/settings/telegram', { method: 'PUT', body: { url: url || null } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the link') };
  }
  revalidatePath('/settings');
  return { ok: url ? 'Saved. The “Telegram group” button now shows on the site.' : 'Removed. The Telegram button no longer shows.' };
}

/** The WhatsApp group link for the site's floating button (empty = remove the button). */
export async function saveWhatsappAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const url = String(form.get('url') ?? '').trim().slice(0, 200);
  try {
    await apiRequest('/settings/whatsapp', { method: 'PUT', body: { url: url || null } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the link') };
  }
  revalidatePath('/settings');
  return { ok: url ? 'Saved. The “WhatsApp group” button now shows on the site.' : 'Removed. The WhatsApp button no longer shows.' };
}

export async function recordMoneyAction(playerId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const type = String(form.get('type'));
  if (!['deposit', 'credit', 'debit'].includes(type)) return { error: 'Choose a type' };
  try {
    const r = await apiRequest<{ duplicate: boolean; balanceCents: number }>(`/players/${id(playerId)}/wallet`, {
      method: 'POST',
      body: {
        type,
        amountUsd: Math.round(Number(form.get('amountUsd')) * 100) / 100,
        note: String(form.get('note') ?? '').slice(0, 200),
        requestId: String(form.get('requestId') ?? '').slice(0, 64),
      },
    });
    revalidatePath(`/users/${playerId}`);
    return { ok: r.duplicate ? 'Already recorded.' : `Saved. New balance ${formatUsd(r.balanceCents)}.` };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save') };
  }
}

const SYNC_JOBS = ['leagues', 'fixtures', 'odds_near', 'odds_far', 'live_scores', 'live_odds', 'live_details', 'results', 'standings', 'teams', 'h2h', 'cleanup'] as const;

export async function runSyncAction(job: (typeof SYNC_JOBS)[number]): Promise<void> {
  if (!SYNC_JOBS.includes(job)) return;
  try {
    await apiRequest(`/sync/${job}`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/');
}

export type DiagnoseReport = {
  checkedAt: string;
  requests: number;
  findings: { level: 'ok' | 'warn' | 'bad'; text: string }[];
  samples: { match: string; bookmakers: number; bets: number; options: number; marketsWeMake: number; marketsStored: number }[];
};
export type DiagnoseState = { report?: DiagnoseReport; error?: string };

/** "Diagnose API-Football": a few real requests with the stored key, compared with what the site has. */
export async function diagnoseAction(): Promise<DiagnoseState> {
  try {
    return { report: await apiRequest<DiagnoseReport>('/sync/diagnose/run', { method: 'POST' }) };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not run the check') };
  }
}

export type PasswordState = { error?: string; ok?: boolean };

export async function changePasswordAction(_prev: PasswordState, form: FormData): Promise<PasswordState> {
  const currentPassword = String(form.get('currentPassword') ?? '');
  const newPassword = String(form.get('newPassword') ?? '');
  if (newPassword !== String(form.get('confirmPassword') ?? '')) return { error: 'The new passwords do not match' };
  try {
    await apiRequest('/me/password', { method: 'POST', body: { currentPassword, newPassword } });
    return { ok: true };
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof ApiError) {
      const issues = (err.body as { issues?: { message: string }[] } | undefined)?.issues;
      return { error: issues?.[0]?.message ?? err.message };
    }
    return { error: 'Could not change the password' };
  }
}

/* ---------------- promotions, free bets, agent competitions ---------------- */

const cents = (form: FormData, k: string) => Math.round(Number(form.get(k) ?? 0) * 100);
const bp = (form: FormData, k: string) => Math.round(Number(form.get(k) ?? 0) * 100);

/**
 * Deposit bonus levels from the form's level rows. The first level's percentage and the overall
 * range and cap are also kept in the single fields (older code and summaries read them).
 */
function depositLevels(form: FormData) {
  const c = (v: FormDataEntryValue | undefined) => Math.round(Number(v ?? 0) * 100);
  const from = form.getAll('levelFrom');
  const to = form.getAll('levelTo');
  const pct = form.getAll('levelPct');
  const max = form.getAll('levelMax');
  if (form.get('reward') === 'free_bet') {
    // Free-bet levels: number of free-bet tickets and the stake of each, per deposit range (always saved as levels).
    const n = form.getAll('levelCount');
    const each = form.getAll('levelEach');
    const fl = from.map((f, i) => ({ fromCents: c(f), toCents: c(to[i]), freeBets: Math.round(Number(n[i] ?? 0)), freeBetCents: c(each[i]) }));
    return { percentBp: 10_000, maxBonusCents: 0, minDepositCents: fl[0]?.fromCents ?? 0, maxDepositCents: fl.at(-1)?.toCents ?? 0, levels: fl };
  }
  const levels = from.map((f, i) => ({ fromCents: c(f), toCents: c(to[i]), percentBp: c(pct[i]), maxBonusCents: c(max[i]) }));
  const first = levels[0] ?? { fromCents: 0, toCents: 0, percentBp: 0, maxBonusCents: 0 };
  const last = levels.at(-1) ?? first;
  return {
    percentBp: first.percentBp,
    minDepositCents: first.fromCents,
    maxDepositCents: last.toCents,
    maxBonusCents: levels.length === 1 ? first.maxBonusCents : levels.some((l) => l.maxBonusCents === 0) ? 0 : Math.max(...levels.map((l) => l.maxBonusCents)),
    // One level is a plain deposit bonus (from $, up to $, one percentage).
    levels: levels.length > 1 ? levels : [],
  };
}
const isoOrNull = (v: FormDataEntryValue | null) => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** "Who can get it" conditions sent by the form as JSON (checked again by the API). */
function audienceFrom(form: FormData): unknown[] {
  try {
    const v = JSON.parse(String(form.get('audience') ?? '[]'));
    return Array.isArray(v) ? v.slice(0, 11) : [];
  } catch {
    return [];
  }
}

/** How many active players match the conditions right now. */
export async function audienceSizeAction(audienceJson: string): Promise<string> {
  let audience: unknown = [];
  try {
    audience = JSON.parse(String(audienceJson).slice(0, 5000));
  } catch {
    return 'Check the conditions';
  }
  try {
    const r = await apiRequest<{ players: number; forWho: string }>('/promotions/audience-size', { method: 'POST', body: { audience } });
    return `${r.players.toLocaleString('en-US')} player${r.players === 1 ? '' : 's'} match now · ${r.forWho}`;
  } catch (err) {
    unstable_rethrow(err);
    return errorMessage(err, 'Check the conditions');
  }
}

/** The promotion the form describes (shared by create and edit). */
function promotionFromForm(form: FormData): { formType: string; body: { type: string; name: string; description: string | null; rules: unknown; active: boolean; startsAt: string | null; endsAt: string | null } } | { error: string } {
  const formType = String(form.get('type'));
  if (!['deposit', 'cashback', 'big_friday', 'offer', 'promo_code'].includes(formType)) return { error: 'Choose a promotion type' };
  // A promo code is an offer players claim by typing its code.
  const type = formType === 'promo_code' ? 'offer' : formType;
  const audience = audienceFrom(form);
  const reward = form.get('reward') === 'free_bet' ? 'free_bet' : 'cash';
  // Bet through (× the bonus): empty = not set (deposit bonuses then use the default in Settings).
  const w = String(form.get('wagering') ?? '').trim();
  const wagering = reward === 'cash' && w !== '' && Number.isFinite(Number(w)) ? Math.round(Number(w) * 100) / 100 : undefined;
  const terms = String(form.get('terms') ?? '').trim().slice(0, 2000) || undefined;
  const extra = { ...(wagering !== undefined ? { wagering } : {}), ...(terms ? { terms } : {}) };
  const base = {
    audience,
    reward,
    freeBetMinOddsMilli: Math.max(1000, Math.round(Number(form.get('freeBetMinOdds') || 1) * 1000)),
    freeBetExpiryDays: Math.max(1, Math.round(Number(form.get('freeBetExpiryDays') || 7))),
    ...extra,
  };
  const target = String(form.get('target') ?? 'none');
  const useBy = isoOrNull(form.get('useBy'));
  if (type === 'offer' && !useBy) return { error: 'Set the "use by" date and time' };
  const minDeposit = formType === 'promo_code' ? cents(form, 'minDepositUsd') : 0;
  const rules =
    formType === 'promo_code'
      ? {
          reward,
          amountCents: cents(form, 'amountUsd'),
          freeBetMinOddsMilli: base.freeBetMinOddsMilli,
          code: String(form.get('code') ?? '').trim().toUpperCase().slice(0, 20),
          // Minimum deposit since the code started; none = no deposit needed.
          target: minDeposit > 0 ? 'deposits' : 'none',
          targetValue: minDeposit,
          maxClaims: Math.max(0, Math.round(Number(form.get('maxClaims') || 0))),
          useBy,
          audience,
          ...extra,
        }
      : type === 'offer'
      ? {
          reward,
          amountCents: cents(form, 'amountUsd'),
          freeBetMinOddsMilli: base.freeBetMinOddsMilli,
          target,
          // Money targets are entered in dollars, ticket targets as a number of tickets.
          targetValue: target === 'tickets' ? Math.round(Number(form.get('targetValue') || 0)) : target === 'none' ? 0 : cents(form, 'targetValue'),
          useBy,
          audience,
          ...extra,
        }
      : type === 'deposit'
      ? {
          ...base,
          frequency: String(form.get('frequency') || 'first'),
          firstDepositOnly: form.get('frequency') === 'first',
          ...depositLevels(form),
        }
      : type === 'cashback'
        ? { ...base, period: form.get('period') === 'daily' ? 'daily' : 'weekly', percentBp: bp(form, 'percent'), minLossCents: cents(form, 'minUsd'), maxCashbackCents: cents(form, 'maxUsd') }
        : {
            ...base,
            minStakeCents: cents(form, 'minUsd'),
            mode: form.get('mode') === 'percent' ? 'percent' : 'fixed',
            amountCents: cents(form, 'amountUsd'),
            percentBp: bp(form, 'percent'),
            maxRewardCents: form.get('mode') === 'percent' ? cents(form, 'maxUsd') : cents(form, 'amountUsd'),
          };
  return {
    formType,
    body: {
      type,
      name: String(form.get('name') ?? '').slice(0, 80),
      description: String(form.get('description') ?? '').trim().slice(0, 300) || null,
      rules,
      active: form.get('active') === 'on',
      startsAt: isoOrNull(form.get('startsAt')),
      endsAt: isoOrNull(form.get('endsAt')),
    },
  };
}

export async function createPromotionAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const p = promotionFromForm(form);
  if ('error' in p) return { error: p.error };
  try {
    await apiRequest('/promotions', { method: 'POST', body: { ...p.body, description: p.body.description ?? undefined } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not create the promotion') };
  }
  revalidatePath('/promotions');
  return { ok: p.formType === 'promo_code' ? 'Promo code saved.' : 'Promotion saved.' };
}

/** Saves changes to an existing promotion (its type stays the same). */
export async function updatePromotionAction(promotionId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const p = promotionFromForm(form);
  if ('error' in p) return { error: p.error };
  const { type: _type, ...patch } = p.body;
  try {
    await apiRequest(`/promotions/${id(promotionId)}`, { method: 'PATCH', body: patch });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the changes') };
  }
  revalidatePath('/promotions');
  return { ok: 'Changes saved.' };
}

export async function setPromotionActive(promotionId: number, active: boolean) {
  await apiRequest(`/promotions/${id(promotionId)}`, { method: 'PATCH', body: { active: Boolean(active) } });
  revalidatePath('/promotions');
}

export async function runPromotionsAction(): Promise<void> {
  try {
    await apiRequest('/promotions/run', { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/promotions');
}

export async function deletePromotionAction(promotionId: number) {
  try {
    await apiRequest(`/promotions/${id(promotionId)}`, { method: 'DELETE' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/promotions');
}

export async function deleteBonusAction(bonusId: number) {
  try {
    await apiRequest(`/bonuses/${id(bonusId)}/delete`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/bonuses');
}

export async function deleteCompetitionAction(competitionId: number) {
  try {
    await apiRequest(`/agent-competitions/${id(competitionId)}`, { method: 'DELETE' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/agent-competitions', 'layout');
}

export async function deleteBroadcastAction(notificationId: number) {
  try {
    await apiRequest(`/notifications/${id(notificationId)}`, { method: 'DELETE' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/notifications');
}

export async function cancelFreeBet(freeBetId: number) {
  try {
    await apiRequest(`/free-bets/${id(freeBetId)}/cancel`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/free-bets');
}

export async function createCompetitionAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const metric = String(form.get('metric'));
  const money = metric === 'deposit_volume' || metric === 'stake_volume';
  const tiers = [];
  for (let i = 1; i <= 5; i++) {
    const t = String(form.get(`target${i}`) ?? '').trim();
    const r = String(form.get(`reward${i}`) ?? '').trim();
    if (!t && !r) continue;
    tiers.push({ target: money ? Math.round(Number(t) * 100) : Math.round(Number(t)), rewardCents: Math.round(Number(r) * 100) });
  }
  if (tiers.length === 0) return { error: 'Add at least one target level' };
  const startsAt = isoOrNull(form.get('startsAt'));
  const endsAt = isoOrNull(form.get('endsAt'));
  if (!startsAt || !endsAt) return { error: 'Choose the start and end' };
  try {
    await apiRequest('/agent-competitions', {
      method: 'POST',
      body: {
        name: String(form.get('name') ?? '').slice(0, 80),
        description: String(form.get('description') ?? '').slice(0, 300) || undefined,
        metric,
        startsAt,
        endsAt,
        tiers,
        ...(metric === 'depositing_signups' ? { minDepositCents: cents(form, 'minDepositUsd') } : {}),
        ...targetFrom(form, metric === 'deposit_volume' || metric === 'stake_volume'),
      },
    });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not create the competition') };
  }
  revalidatePath('/agent-competitions');
  return { ok: 'Competition created.' };
}

/** The "Target to beat" fields: money metrics in $, counts as whole numbers; empty = none. */
function targetFrom(form: FormData, money: boolean) {
  const raw = String(form.get('targetToBeat') ?? '').trim();
  const n = Number(raw);
  const targetToBeat = raw && Number.isFinite(n) && n > 0 ? (money ? Math.round(n * 100) : Math.round(n)) : null;
  return { targetToBeat, targetRequired: Boolean(targetToBeat) && form.get('targetRequired') === 'on' };
}

export async function setCompetitionTargetAction(competitionId: number, money: boolean, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  try {
    await apiRequest(`/agent-competitions/${id(competitionId)}`, { method: 'PATCH', body: targetFrom(form, money) });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the target') };
  }
  revalidatePath('/agent-competitions');
  revalidatePath(`/agent-competitions/${id(competitionId)}`);
  return { ok: 'Saved. Agents see it on their leaderboard.' };
}

export async function setCompetitionRunning(competitionId: number, active: boolean) {
  await apiRequest(`/agent-competitions/${id(competitionId)}`, { method: 'PATCH', body: { active: Boolean(active) } });
  revalidatePath('/agent-competitions');
}

export async function evaluateCompetitionsAction(): Promise<void> {
  try {
    await apiRequest('/agent-competitions/evaluate', { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/agent-competitions', 'layout');
}

/** Creates the ready-made set of hard competitions in one tap (skips any already running). */
export async function createCompetitionPresetsAction(): Promise<void> {
  let created = 0;
  try {
    created = (await apiRequest<{ created: string[] }>('/agent-competitions/presets', { method: 'POST' })).created.length;
  } catch (err) {
    unstable_rethrow(err);
    redirect('/agent-competitions?presets=error');
  }
  revalidatePath('/agent-competitions', 'layout');
  redirect(`/agent-competitions?presets=${created}`);
}

/* ---------------- betting settings & rules ---------------- */

export async function saveBettingSettingsAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const num = (k: string) => Number(form.get(k));
  const body = {
    bettingEnabled: form.get('bettingEnabled') === 'on',
    liveBettingEnabled: form.get('liveBettingEnabled') === 'on',
    minStakeUsd: Math.round(num('minStakeUsd') * 100) / 100,
    maxStakeUsd: Math.round(num('maxStakeUsd') * 100) / 100,
    maxPayoutUsd: Math.round(num('maxPayoutUsd') * 100) / 100,
    maxSelections: Math.round(num('maxSelections')),
    postponedVoidHours: num('postponedVoidHours'),
    liveBetDelaySeconds: num('liveBetDelaySeconds'),
    liveOddsMaxAgeSeconds: Math.round(num('liveOddsMaxAgeSeconds')),
    liveGoalLockSeconds: Math.round(num('liveGoalLockSeconds')),
    liveCutoffMinute: Math.round(num('liveCutoffMinute')),
    liveLateMarkets: form.getAll('liveLateMarkets').map(String).slice(0, 20),
    liveLateCutoffMinute: Math.round(num('liveLateCutoffMinute')),
    cashoutEnabled: form.get('cashoutEnabled') === 'on',
    cashoutPercent: Math.round(num('cashoutPercent') * 100) / 100,
    postponedDeductionPercent: Math.round(num('postponedDeductionPercent') * 100) / 100,
    liveRedCardLockSeconds: Math.round(num('liveRedCardLockSeconds')),
    liveBigLeadGoals: Math.round(num('liveBigLeadGoals')),
    liveMinOdds: Math.round(num('liveMinOdds') * 100) / 100,
    combinedEnabled: form.get('combinedEnabled') === 'on',
    combinedMarginPercent: Math.round(num('combinedMarginPercent') * 100) / 100,
    depositEcocash: form.get('depositEcocash') === 'on',
    depositInnbucks: form.get('depositInnbucks') === 'on',
    depositCard: form.get('depositCard') === 'on',
    minDepositUsd: Math.round(num('minDepositUsd') * 100) / 100,
    maxDepositUsd: Math.round(num('maxDepositUsd') * 100) / 100,
    zigDepositsEnabled: form.get('zigDepositsEnabled') === 'on',
    zigPerUsd: Math.round(num('zigPerUsd') * 1000) / 1000,
    withdrawalsEnabled: form.get('withdrawalsEnabled') === 'on',
    withdrawalDays: form.getAll('withdrawalDay').map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
    minWithdrawalUsd: Math.round(num('minWithdrawalUsd') * 100) / 100,
    maxWithdrawalUsd: Math.round(num('maxWithdrawalUsd') * 100) / 100,
    withdrawalFeePercent: 0,
    withdrawalForfeitsFreeBets: true,
    freeBetMaxSelections: Math.round(num('freeBetMaxSelections')),
    freeBetMinTotalOdds: Math.round(num('freeBetMinTotalOdds') * 100) / 100,
    bonusBettingEnabled: form.get('bonusBettingEnabled') === 'on',
    bonusMinSelections: Math.round(num('bonusMinSelections')),
    bonusMaxSelections: Math.round(num('bonusMaxSelections')),
    bonusMinSelectionOdds: Math.round(num('bonusMinSelectionOdds') * 100) / 100,
    bonusMinTotalOdds: Math.round(num('bonusMinTotalOdds') * 100) / 100,
    bonusMaxWinUsd: Math.round(num('bonusMaxWinUsd') * 100) / 100,
    bonusExpiryHours: Math.round(num('bonusExpiryHours')),
    depositBonusWagering: Math.round(num('depositBonusWagering')),
    freeSpinsEnabled: form.get('freeSpinsEnabled') === 'on',
    freeSpinValueUsd: Math.round(num('freeSpinValueUsd') * 100) / 100,
    freeSpinMaxSpins: Math.round(num('freeSpinMaxSpins')),
    freeSpinMaxWinUsd: Math.round(num('freeSpinMaxWinUsd') * 100) / 100,
    freeSpinExpiryDays: Math.round(num('freeSpinExpiryDays')),
  };
  try {
    await apiRequest('/settings/betting', { method: 'PATCH', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the settings') };
  }
  revalidatePath('/settings');
  return { ok: 'Settings saved. The website uses them within 15 seconds.' };
}

/** The one losing match refund settings (Loss refunds page). */
export async function saveRefundSettingsAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const num = (k: string) => Number(form.get(k));
  const body = {
    oneLossRefundEnabled: form.get('oneLossRefundEnabled') === 'on',
    oneLossMinOdds: Math.round(num('oneLossMinOdds') * 100) / 100,
    oneLossDivisor: Math.round(num('oneLossDivisor') * 1000) / 1000,
    oneLossMinStakeUsd: Math.round(num('oneLossMinStakeUsd') * 100) / 100,
    oneLossMaxRefundUsd: Math.round(num('oneLossMaxRefundUsd') * 100) / 100,
  };
  try {
    await apiRequest('/settings/betting', { method: 'PATCH', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the refund settings') };
  }
  revalidatePath('/refunds');
  return { ok: 'Refund settings saved. They apply within 15 seconds.' };
}

export async function resetRefundSettingsAction(): Promise<void> {
  try {
    await apiRequest('/settings/betting', { method: 'PATCH', body: { reset: ['oneLossRefundEnabled', 'oneLossMinOddsMilli', 'oneLossDivisorMilli', 'oneLossMinStakeCents', 'oneLossMaxRefundCents'] } });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/refunds');
  // A new address redraws the form with the default values.
  redirect(`/refunds?reset=${Date.now()}`);
}

export async function resetBettingSettingsAction(): Promise<void> {
  const keys = ['bettingEnabled', 'liveBettingEnabled', 'minStakeCents', 'maxStakeCents', 'maxPayoutCents', 'maxSelections', 'postponedVoidHours', 'postponedDeductionBp', 'liveBetDelaySeconds', 'liveOddsMaxAgeSeconds', 'liveGoalLockSeconds', 'liveCutoffMinute', 'liveLateMarkets', 'liveLateCutoffMinute', 'liveRedCardLockSeconds', 'liveBigLeadGoals', 'liveMinOddsMilli', 'cashoutEnabled', 'cashoutMarginBp', 'combinedEnabled', 'combinedMarginBp', 'oneLossRefundEnabled', 'oneLossMinOddsMilli', 'oneLossDivisorMilli', 'oneLossMinStakeCents', 'oneLossMaxRefundCents', 'depositEcocash', 'depositOnemoney', 'depositInnbucks', 'depositCard', 'minDepositCents', 'maxDepositCents', 'withdrawalsEnabled', 'withdrawalDays', 'minWithdrawalCents', 'maxWithdrawalCents', 'withdrawalTurnoverBp', 'withdrawalFeeBp', 'withdrawalForfeitsFreeBets', 'bonusBettingEnabled', 'bonusMinSelections', 'bonusMinSelectionOddsMilli', 'bonusMinTotalOddsMilli', 'bonusMaxWinCents', 'bonusExpiryHours', 'depositBonusWagering', 'freeSpinsEnabled', 'freeSpinValueCents', 'freeSpinMaxSpins', 'freeSpinMaxWinCents', 'freeSpinExpiryDays'];
  try {
    await apiRequest('/settings/betting', { method: 'PATCH', body: { reset: keys } });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/settings');
}

export async function saveRulesAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const reset = form.get('intent') === 'reset';
  try {
    await apiRequest('/settings/rules', { method: 'PUT', body: { text: reset ? null : String(form.get('text') ?? '').slice(0, 20_000) } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the rules') };
  }
  revalidatePath('/settings');
  return { ok: reset ? 'Rules reset to the standard text.' : 'Rules saved. Players see them on the Betting rules page.' };
}

export async function broadcastAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  try {
    await apiRequest('/notifications', {
      method: 'POST',
      body: {
        title: String(form.get('title') ?? '').slice(0, 80),
        body: String(form.get('body') ?? '').slice(0, 500),
        url: String(form.get('url') ?? '').trim().slice(0, 200),
        push: form.get('push') === 'on',
      },
    });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not send the notification') };
  }
  revalidatePath('/notifications');
  return { ok: 'Sent to all players.' };
}

/* ---------------- support & chat moderation ---------------- */

export async function replySupportAction(conversationId: number, body: string, imageId: string | null): Promise<SimpleState> {
  try {
    await apiRequest(`/chat/support/${id(conversationId)}/messages`, { method: 'POST', body: { body: body.slice(0, 2000) || null, imageId: imageId && /^[a-f0-9]{32}$/.test(imageId) ? imageId : null } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not send') };
  }
  revalidatePath(`/support/${conversationId}`);
  return { ok: 'Sent' };
}

export async function setSupportStatusAction(conversationId: number, status: 'open' | 'closed') {
  if (status !== 'open' && status !== 'closed') return;
  await apiRequest(`/chat/support/${id(conversationId)}/status`, { method: 'POST', body: { status } });
  revalidatePath('/support', 'layout');
}

/** Take over a support chat from the AI assistant, or let it answer again. */
export async function setAssistantPausedAction(conversationId: number, paused: boolean) {
  await apiRequest(`/chat/support/${id(conversationId)}/assistant`, { method: 'POST', body: { paused: Boolean(paused) } });
  revalidatePath('/support', 'layout');
}

export async function deleteChatMessageAction(messageId: number) {
  await apiRequest(`/chat/messages/${id(messageId)}/delete`, { method: 'POST' });
  revalidatePath('/chat-moderation');
  revalidatePath('/support', 'layout');
}

export async function resolveReportAction(reportId: number, action: 'dismiss' | 'delete') {
  if (action !== 'dismiss' && action !== 'delete') return;
  await apiRequest(`/chat/reports/${id(reportId)}/resolve`, { method: 'POST', body: { action } });
  revalidatePath('/chat-moderation');
}

export async function moderateChatPlayerAction(userId: number, change: { mutedHours?: number; banned?: boolean }) {
  const body: { mutedHours?: number; banned?: boolean } = {};
  if (typeof change.mutedHours === 'number' && change.mutedHours >= 0 && change.mutedHours <= 24 * 365) body.mutedHours = change.mutedHours;
  if (typeof change.banned === 'boolean') body.banned = change.banned;
  await apiRequest(`/chat/players/${id(userId)}`, { method: 'POST', body });
  revalidatePath('/chat-moderation');
}

/* ---------------- keys & integrations (owner) ---------------- */

export type KeysResult = { error?: string; ok?: string; data?: IntegrationsResponse };

export async function saveKeysAction(values: Record<string, string | null>): Promise<KeysResult> {
  const clean: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(values).slice(0, 30)) {
    if (!/^[A-Z_]{2,60}$/.test(k)) continue;
    clean[k] = v === null ? null : String(v).slice(0, 500);
  }
  try {
    const data = await apiRequest<IntegrationsResponse>('/integrations', { method: 'PUT', body: { values: clean } });
    revalidatePath('/integrations');
    return { ok: 'Saved. The site uses the new keys within 15 seconds.', data };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save') };
  }
}

export async function generatePushKeysAction(subject: string, replace: boolean): Promise<KeysResult> {
  try {
    const data = await apiRequest<IntegrationsResponse>('/integrations/push/generate', { method: 'POST', body: { subject: subject.trim() || undefined, replace: Boolean(replace) } });
    revalidatePath('/integrations');
    return { ok: replace ? 'New push keys created. Players need to turn notifications on again.' : 'Push keys created. Players can now turn on notifications.', data };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not create the keys') };
  }
}

export type TestResult = { ok: boolean; message: string };

export async function testIntegrationAction(kind: 'sports' | 'push' | 'ai' | 'payments' | 'casino', phone?: string): Promise<TestResult> {
  if (!['sports', 'push', 'ai', 'payments', 'casino'].includes(kind)) return { ok: false, message: 'Unknown test' };
  try {
    if (kind === 'payments' || kind === 'casino') {
      const t = await apiRequest<{ ok: boolean; message: string }>(kind === 'payments' ? '/payments/test' : '/casino/test', { method: 'POST', body: {} });
      return { ok: t.ok, message: t.message };
    }
    const r = await apiRequest<Record<string, unknown>>(`/integrations/test/${kind}`, { method: 'POST', body: kind !== 'push' ? {} : { phone: String(phone ?? '').slice(0, 40) } });
    if (!r.ok) return { ok: false, message: String(r.message ?? 'The test failed') };
    if (kind === 'ai') return { ok: true, message: `Connected to ${String(r.model)}. Gemini said: “${String(r.reply).slice(0, 120)}”` };
    if (kind === 'sports') {
      const used = typeof r.requestsToday === 'number' ? `${Number(r.requestsToday).toLocaleString('en-US')} of ${Number(r.dailyLimit ?? 0).toLocaleString('en-US')} requests used today` : '';
      return { ok: true, message: `Connected. Plan: ${r.plan ?? 'unknown'}${r.active ? '' : ' (not active)'}. ${used}`.trim() };
    }
    return { ok: true, message: `Test notification sent to ${String(r.devices)} device(s).` };
  } catch (err) {
    unstable_rethrow(err);
    return { ok: false, message: errorMessage(err, 'The test failed') };
  }
}

/* ---------------- payments ---------------- */

export async function approveDepositAction(depositId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  try {
    await apiRequest(`/payments/deposits/${id(depositId)}/approve`, { method: 'POST', body: { note: String(form.get('note') ?? '').trim().slice(0, 200) } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not approve this deposit') };
  }
  revalidatePath('/payments');
  revalidatePath('/transactions');
  revalidatePath('/', 'layout');
  return { ok: 'Approved: the money was added to the player\'s balance.' };
}

export async function checkDepositAction(depositId: number): Promise<SimpleState> {
  try {
    const r = await apiRequest<{ status: string | null }>(`/payments/deposits/${id(depositId)}/check`, { method: 'POST', body: {} });
    revalidatePath('/payments');
    revalidatePath('/withdrawals');
    revalidatePath('/', 'layout');
    return { ok: r.status === 'paid' ? 'Dischub confirmed it: the money was added to the balance.' : `Checked with Dischub: ${r.status ?? 'unknown'}` };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not check with Dischub') };
  }
}

export async function decideWithdrawalAction(withdrawalId: number, decision: 'approve' | 'reject', _prev: SimpleState, form: FormData): Promise<SimpleState> {
  if (decision !== 'approve' && decision !== 'reject') return { error: 'Unknown action' };
  const note = String(form.get('note') ?? '').trim().slice(0, 200);
  if (decision === 'reject' && note.length < 3) return { error: 'Say why it is not approved (the player sees this)' };
  // Approving: the amount actually sent on EcoCash (no cents); the rest goes back to the player.
  let sentCents: number | undefined;
  if (decision === 'approve') {
    const raw = String(form.get('sentUsd') ?? '').replace(/[,\s]/g, '').replace(/^\$/, '');
    const usd = Number(raw);
    if (!raw || !Number.isFinite(usd) || usd <= 0) return { error: 'Type the amount you sent, e.g. 12' };
    sentCents = Math.round(usd * 100);
  }
  try {
    await apiRequest(`/payments/withdrawals/${id(withdrawalId)}/${decision}`, { method: 'POST', body: { ...(note ? { note } : {}), ...(sentCents ? { sentCents } : {}) } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the decision') };
  }
  revalidatePath('/payments');
  revalidatePath('/withdrawals');
  revalidatePath('/', 'layout');
  return { ok: decision === 'approve' ? 'Marked as sent.' : 'Rejected: the money is back in the player’s balance.' };
}


/* ---------------- bonus account and free spins ---------------- */

export async function cancelFreeSpinsAction(freeSpinsId: number) {
  try {
    await apiRequest(`/free-spins/${id(freeSpinsId)}/cancel`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/free-spins');
}

/* ---------------- player account tools ---------------- */

export async function updatePlayerProfileAction(playerId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const fullName = String(form.get('fullName') ?? '').trim();
  const phone = String(form.get('phone') ?? '').trim();
  try {
    const r = await apiRequest<{ changed: string[] }>(`/players/${id(playerId)}/profile`, { method: 'PATCH', body: { ...(fullName ? { fullName: fullName.slice(0, 100) } : {}), ...(phone ? { phone: phone.slice(0, 40) } : {}) } });
    revalidatePath(`/users/${id(playerId)}`);
    return { ok: r.changed.length ? 'Saved.' : 'Nothing changed.' };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save') };
  }
}

export async function resetPlayerPasswordAction(playerId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const password = String(form.get('password') ?? '');
  try {
    const r = await apiRequest<{ temporaryPassword: string | null }>(`/players/${id(playerId)}/password`, { method: 'POST', body: password ? { password: password.slice(0, 128) } : {} });
    return {
      ok: r.temporaryPassword
        ? `Temporary password: ${r.temporaryPassword} — give it to the player (shown only once). They can change it under My account.`
        : 'New password saved. The player was signed out and can log in with it now.',
    };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not change the password') };
  }
}

/**
 * "Log in as player": opens a 30-minute look-only session on the website. The website and the
 * back office share the domain (the back office is under /admin), so the player sign-in cookie
 * set here is the one the website reads.
 */
export async function staffViewAction(playerId: number): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  try {
    const r = await apiRequest<{ token: string; expiresAt: string }>(`/players/${id(playerId)}/staff-session`, { method: 'POST' });
    (await cookies()).set('bp_session', r.token, {
      httpOnly: true,
      secure: process.env.ADMIN_COOKIE_SECURE !== 'false',
      sameSite: 'lax',
      path: '/',
      expires: new Date(r.expiresAt),
    });
    return { ok: true, url: process.env.PLAYER_SITE_URL || '/' };
  } catch (err) {
    unstable_rethrow(err);
    return { ok: false, message: errorMessage(err, 'Could not open the player view') };
  }
}

export async function giveOfferToAllAction(promotionId: number): Promise<void> {
  try {
    await apiRequest(`/promotions/${id(promotionId)}/give-all`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/promotions');
}

export async function takeBackOfferAction(promotionId: number): Promise<void> {
  try {
    await apiRequest(`/promotions/${id(promotionId)}/take-back`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
  }
  revalidatePath('/promotions');
}

/* ---------------- anti-fraud ---------------- */

export async function reviewFraudAlertAction(alertId: number, decision: 'clear' | 'confirm'): Promise<void> {
  if (decision !== 'clear' && decision !== 'confirm') throw new Error('Invalid decision');
  await apiRequest(`/fraud/alerts/${id(alertId)}/${decision}`, { method: 'POST', body: {} });
  revalidatePath('/fraud');
  revalidatePath('/users');
}

export async function setPlayerFrozenAction(playerId: number, frozen: boolean): Promise<void> {
  await apiRequest(`/fraud/players/${id(playerId)}/freeze`, { method: 'POST', body: { frozen: Boolean(frozen), ...(frozen ? { reason: 'Frozen by staff' } : {}) } });
  revalidatePath('/users');
  revalidatePath(`/users/${id(playerId)}`);
  revalidatePath('/fraud');
}

export async function saveFraudSettingsAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const act = (k: string) => String(form.get(`${k}.action`) ?? 'flag');
  const num = (k: string) => Math.round(Number(form.get(k) ?? 0));
  const body = {
    enabled: form.get('enabled') === 'on',
    multiAccount: { action: act('multiAccount'), maxAccountsPerIp: num('multiAccount.maxAccountsPerIp'), windowHours: num('multiAccount.windowHours') },
    sharedWithdrawalNumber: { action: act('sharedWithdrawalNumber') },
    quickWithdrawal: { action: act('quickWithdrawal'), minStakePercent: num('quickWithdrawal.minStakePercent') },
    betVelocity: { action: act('betVelocity'), maxTicketsPerMinute: num('betVelocity.maxTicketsPerMinute') },
    promoAbuse: { action: act('promoAbuse') },
  };
  try {
    await apiRequest('/fraud/settings', { method: 'PUT', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the anti-fraud settings') };
  }
  revalidatePath('/fraud');
  return { ok: 'Anti-fraud settings saved.' };
}

/** Staff enter the result of a market with no automatic rule (corners, cards, scorers…). */
export async function saveStaffResultAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const marketId = id(Number(form.get('marketId')));
  const ids = String(form.get('selectionIds') ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  const voidAll = form.get('all') === 'void';
  const RESULTS = ['won', 'lost', 'void', 'half_won', 'half_lost'] as const;
  type R = (typeof RESULTS)[number];
  const results: { selectionId: number; result: R }[] = [];
  for (const selectionId of ids) {
    const r = voidAll ? 'void' : String(form.get(`r_${selectionId}`) ?? '');
    if (!(RESULTS as readonly string[]).includes(r)) return { error: 'Mark every option as Won, Lost or Void first.' };
    results.push({ selectionId, result: r as R });
  }
  if (!results.length) return { error: 'Mark every option as Won, Lost or Void first.' };
  let settled: { selections: number; tickets: number };
  try {
    settled = await apiRequest(`/tickets/staff-markets/${marketId}`, { method: 'POST', body: { results } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the result') };
  }
  revalidatePath('/settle-markets');
  // The market leaves the list once settled, so the message is shown at the top of the page.
  redirect(`/settle-markets?saved=${settled.tickets}`);
}

/* ---------------- free spins and bulk bonus for everyone (or a group) ---------------- */

export async function giveFreeSpinsAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const body = {
    audience: audienceFrom(form),
    spinValueCents: cents(form, 'valueUsd'),
    spins: Math.round(Number(form.get('spins') || 0)),
    days: Math.round(Number(form.get('days') || 0)),
    requestId: String(form.get('requestId') ?? '').slice(0, 40),
  };
  try {
    const r = await apiRequest<{ players: number; totalCents: number }>('/free-spins/give', { method: 'POST', body });
    revalidatePath('/free-spins');
    return { ok: `Giving ${body.spins} free spins to ${r.players.toLocaleString('en-US')} player${r.players === 1 ? '' : 's'} (total value ${formatUsd(r.totalCents)}). They are notified; refresh in a moment to see them below.` };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not give the free spins') };
  }
}

function bulkFromForm(form: FormData) {
  return {
    what: form.get('what') === 'take' ? ('take' as const) : ('give' as const),
    audience: audienceFrom(form),
    amountCents: cents(form, 'amountUsd'),
  };
}

/** How many players a bulk grant would reach, and its total. */
export async function bulkPreviewAction(form: FormData): Promise<{ ok: boolean; text: string; players: number }> {
  const v = bulkFromForm(form);
  try {
    const r = await apiRequest<{ players: number; totalCents: number; forWho: string }>('/bulk-bonus/preview', { method: 'POST', body: v });
    const n = `${r.players.toLocaleString('en-US')} player${r.players === 1 ? '' : 's'}`;
    const text = v.what === 'give' ? `${n} will get ${formatUsd(v.amountCents)} each: ${formatUsd(r.totalCents)} in total. ${r.forWho}.` : `${n} have bonus money: up to ${formatUsd(r.totalCents)} will be taken back in total. ${r.forWho}.`;
    return { ok: true, text, players: r.players };
  } catch (err) {
    unstable_rethrow(err);
    return { ok: false, text: errorMessage(err, 'Check the form'), players: 0 };
  }
}

export async function bulkBonusAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const v = bulkFromForm(form);
  const w = String(form.get('wagering') ?? '').trim();
  const body = {
    ...v,
    name: String(form.get('name') ?? '').trim().slice(0, 80),
    wagering: w && Number.isFinite(Number(w)) ? Math.round(Number(w) * 100) / 100 : 0,
    message: String(form.get('message') ?? '').trim().slice(0, 300) || undefined,
    requestId: String(form.get('requestId') ?? '').slice(0, 40),
  };
  try {
    const r = await apiRequest<{ players: number }>('/bulk-bonus', { method: 'POST', body });
    revalidatePath('/bulk-bonus');
    revalidatePath('/bonuses');
    const n = `${r.players.toLocaleString('en-US')} player${r.players === 1 ? '' : 's'}`;
    return { ok: v.what === 'give' ? `Giving ${formatUsd(v.amountCents)} bonus to ${n}. They are notified.` : `Taking back up to ${formatUsd(v.amountCents)} bonus from ${n}.` };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not do the bulk bonus') };
  }
}

/* ---------------- business finance (owner only) ---------------- */

/** The payment gateway's fee on deposits (a business cost, worked out automatically). */
export async function setGatewayFeeAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const percent = Math.round(Number(String(form.get('percent') ?? '').replace(',', '.')) * 100) / 100;
  if (!Number.isFinite(percent) || percent < 0 || percent > 20) return { error: 'Type a percentage between 0 and 20.' };
  try {
    const since = String(form.get('since') ?? '');
    await apiRequest('/finance/gateway-fee', { method: 'PUT', body: { percent, ...(/^\d{4}-\d{2}-\d{2}$/.test(since) ? { since } : {}) } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the gateway fee') };
  }
  revalidatePath('/');
  revalidatePath('/finance');
  return { ok: `Saved: the gateway takes ${percent}% of every deposit made through it, counted from ${String(form.get('since') ?? 'today')}.` };
}

/** The owner types the money in the bank now; the site keeps it up to date from then on. */
export async function setBankAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const raw = String(form.get('amountUsd') ?? '').replace(/[,$\s]/g, '');
  const usd = Number(raw);
  if (!raw || !Number.isFinite(usd) || usd < 0) return { error: 'Type the amount in the bank, for example 2500.00' };
  try {
    await apiRequest('/finance/bank', {
      method: 'POST',
      body: { amountCents: Math.round(usd * 100), note: String(form.get('note') ?? '').trim().slice(0, 300) || undefined },
    });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the bank amount') };
  }
  revalidatePath('/');
  revalidatePath('/finance');
  return { ok: `Saved: ${formatUsd(Math.round(usd * 100))} in the business now. Recording starts from here: deposits and money invested are added; withdrawals, expenses and partner payments are taken off.` };
}

export async function addBusinessEntryAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const k = form.get('kind');
  const kind = k === 'investment' || k === 'distribution' ? k : 'expense';
  const partner = Number(form.get('partnerId') ?? 0);
  const body = {
    kind,
    partnerId: partner > 0 ? partner : undefined,
    category: String(form.get('category') ?? '').trim().slice(0, 40),
    amountCents: cents(form, 'amountUsd'),
    note: String(form.get('note') ?? '').trim().slice(0, 300) || undefined,
    occurredOn: String(form.get('occurredOn') ?? ''),
  };
  try {
    await apiRequest('/finance/entries', { method: 'POST', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save it') };
  }
  revalidatePath('/finance');
  return { ok: kind === 'expense' ? `Expense of ${formatUsd(body.amountCents)} saved.` : kind === 'distribution' ? `Profit paid out ${formatUsd(body.amountCents)}, saved.` : `${formatUsd(body.amountCents)} invested, saved.` };
}

export async function savePartnerAction(partnerId: number | null, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const body = {
    name: String(form.get('name') ?? '').trim().slice(0, 80),
    ownershipPercent: Math.round(Number(form.get('ownershipPercent') ?? 0) * 100) / 100,
    note: String(form.get('note') ?? '').trim().slice(0, 300) || undefined,
    active: partnerId ? form.get('active') === 'on' : true,
    accountPhone: String(form.get('accountPhone') ?? '').trim().slice(0, 30),
    capitalReturnable: form.get('capitalReturnable') !== 'no',
    maxDailyEarningsCents: optionalCents(form.get('maxDailyEarnings')),
    earningsStart: String(form.get('earningsStart') ?? '') || undefined,
    earningsUntil: String(form.get('earningsUntil') ?? ''),
  };
  try {
    await apiRequest(partnerId ? `/finance/partners/${id(partnerId)}` : '/finance/partners', { method: partnerId ? 'PATCH' : 'POST', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the partner') };
  }
  revalidatePath('/finance');
  return { ok: `${body.name} saved.` };
}

export async function deletePartnerAction(partnerId: number) {
  await apiRequest(`/finance/partners/${id(partnerId)}`, { method: 'DELETE' });
  revalidatePath('/finance');
}

export async function deleteBusinessEntryAction(entryId: number) {
  await apiRequest(`/finance/entries/${id(entryId)}`, { method: 'DELETE' });
  revalidatePath('/finance');
}

/* ---------------- requests to become an agent ---------------- */

export async function approveAgentRequestAction(requestId: number, _prev: SimpleState): Promise<SimpleState> {
  try {
    await apiRequest(`/agent-applications/${id(requestId)}/approve`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not approve') };
  }
  revalidatePath('/agents');
  return { ok: 'Approved.' };
}

/** Adds money to or takes money off an agent's locked account (released with commission on Wednesday). */
export async function adjustAgentAccountAction(agentId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const direction = form.get('direction') === 'subtract' ? 'subtract' : 'add';
  const amountUsd = Number(form.get('amountUsd'));
  const reason = String(form.get('reason') ?? '').trim().slice(0, 300);
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) return { error: 'Enter an amount above $0' };
  if (reason.length < 3) return { error: 'Give a reason (the agent sees it)' };
  let lockedCents = 0;
  try {
    lockedCents = (await apiRequest<{ lockedCents: number }>(`/agents/${id(agentId)}/adjust`, { method: 'POST', body: { direction, amountUsd, reason } })).lockedCents;
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not change the agent account') };
  }
  revalidatePath('/agents');
  const cents = Math.round(amountUsd * 100);
  return { ok: `${direction === 'add' ? 'Added' : 'Took off'} ${formatUsd(cents)}. Locked account now ${formatUsd(lockedCents)}.` };
}

export async function rejectAgentRequestAction(requestId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const reason = String(form.get('reason') ?? '').trim().slice(0, 300);
  if (reason.length < 2) return { error: 'Give a reason' };
  try {
    await apiRequest(`/agent-applications/${id(requestId)}/reject`, { method: 'POST', body: { reason } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not reject') };
  }
  revalidatePath('/agents');
  return { ok: 'Rejected.' };
}

/* ---------------- Zoom Football ---------------- */

const zoomBase = (product: string) => (product === 'virtual' ? 'virtual' : 'zoom');
const zoomPage = (product: string) => (product === 'virtual' ? '/virtual-soccer' : '/zoom');

export async function saveZoomSettingsAction(product: 'zoom' | 'virtual', _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const n = (k: string) => Math.round(Number(form.get(k) ?? 0));
  const body = {
    enabled: form.get('enabled') === 'on',
    matchSeconds: n('matchSeconds'),
    halftimeSeconds: n('halftimeSeconds'),
    breakSeconds: n('breakSeconds'),
    marginBp: Math.round(Number(form.get('marginPercent') ?? 0) * 100),
    closeSeconds: n('closeSeconds'),
    roundsAhead: n('roundsAhead'),
    maxLegs: n('maxLegs'),
  };
  try {
    await apiRequest(`/${zoomBase(product)}/settings`, { method: 'PUT', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the settings') };
  }
  revalidatePath(zoomPage(product));
  return { ok: 'Saved. The new settings apply to rounds scheduled from now on.' };
}

export async function updateZoomTeamAction(teamId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const body = { name: String(form.get('name') ?? '').trim().slice(0, 60), short: String(form.get('short') ?? '').trim().slice(0, 4), rating: Math.round(Number(form.get('rating') ?? 0)) };
  try {
    await apiRequest(`/zoom/teams/${id(teamId)}`, { method: 'PATCH', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the team') };
  }
  revalidatePath('/zoom');
  revalidatePath('/virtual-soccer');
  return { ok: 'Saved' };
}

export async function setZoomLeagueActiveAction(product: 'zoom' | 'virtual', leagueId: number, active: boolean) {
  await apiRequest(`/${zoomBase(product)}/leagues/${id(leagueId)}`, { method: 'PATCH', body: { active: Boolean(active) } });
  revalidatePath(zoomPage(product));
}

export async function zoomTickAction() {
  await apiRequest('/zoom/tick', { method: 'POST' });
  revalidatePath('/zoom');
  revalidatePath('/virtual-soccer');
}

/** VIP cashback levels and daily streak rewards (Rewards page). */
export async function saveRewardsAction(_prev: AgentFormState, form: FormData): Promise<AgentFormState> {
  const n = (v: FormDataEntryValue | null | undefined) => Math.round(Number(v ?? 0) * 100) / 100;
  const names = form.getAll('vipName');
  const mins = form.getAll('vipMin');
  const pcts = form.getAll('vipPct');
  const caps = form.getAll('vipCap');
  const body = {
    vip: {
      enabled: form.get('vipEnabled') === 'on',
      reward: form.get('vipReward') === 'free_bet' ? 'free_bet' : 'cash',
      freeBetMinOdds: n(form.get('vipMinOdds')),
      freeBetExpiryDays: Math.round(Number(form.get('vipExpiry') ?? 7)),
      levels: names.map((name, i) => ({ name: String(name), minWeeklyStakeUsd: n(mins[i]), cashbackPercent: n(pcts[i]), maxCashbackUsd: n(caps[i]) })),
    },
    streak: {
      enabled: form.get('streakEnabled') === 'on',
      minStakeUsd: n(form.get('streakMinStake')),
      dayRewardsUsd: form.getAll('streakDay').map((v) => n(v)),
      freeBetMinOdds: n(form.get('streakMinOdds')),
      freeBetExpiryDays: Math.round(Number(form.get('streakExpiry') ?? 2)),
    },
  };
  try {
    await apiRequest('/rewards', { method: 'PATCH', body });
    revalidatePath('/rewards');
    return { ok: 'Saved.' };
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof ApiError) {
      const issues = (err.body as { issues?: { message: string }[] } | undefined)?.issues;
      return { error: issues?.[0]?.message ?? err.message };
    }
    return { error: 'Could not save the rewards' };
  }
}

/* ---------------- maintenance mode ---------------- */

export async function saveMaintenanceAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const enabled = form.get('enabled') === 'on';
  const endsAt = String(form.get('endsAtIso') ?? '').trim();
  const body = { enabled, message: String(form.get('message') ?? '').trim().slice(0, 500) || null, endsAt: enabled && endsAt ? endsAt : null };
  try {
    await apiRequest('/maintenance', { method: 'PUT', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save maintenance mode') };
  }
  revalidatePath('/', 'layout');
  return { ok: enabled ? 'Maintenance mode is ON: players now see the “back soon” page.' : 'Maintenance mode is OFF: the site is open to players again.' };
}

/* ---------------- manual EcoCash deposits ---------------- */

export async function decideManualDepositAction(depositId: number, decision: 'approve' | 'reject', _prev: SimpleState, form: FormData): Promise<SimpleState> {
  if (decision !== 'approve' && decision !== 'reject') return { error: 'Unknown action' };
  const note = String(form.get('note') ?? '').trim().slice(0, 300);
  if (decision === 'reject' && note.length < 3) return { error: 'Say why it is rejected (the player sees this)' };
  let reversed = 0;
  try {
    const r = await apiRequest<{ reversedCents?: number }>(`/manual-deposits/${id(depositId)}/${decision}`, { method: 'POST', body: decision === 'reject' ? { reason: note } : note ? { note } : {} });
    reversed = r.reversedCents ?? 0;
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the decision') };
  }
  revalidatePath('/ecocash-deposits');
  return { ok: decision === 'approve' ? 'Approved: the money can now be withdrawn.' : `Rejected${reversed ? `: ${formatUsd(reversed)} taken back from the player` : ''}.` };
}


/* ---------------- partner requests (owner) ---------------- */

export async function setPartnerEnquiryStatusAction(enquiryId: number, status: 'new' | 'contacted' | 'closed') {
  await apiRequest(`/partner-enquiries/${id(enquiryId)}/status`, { method: 'POST', body: { status } });
  revalidatePath('/partner-requests');
}


/* ---------------- partner investments (owner) ---------------- */

/** Dollars typed in a form → cents; empty → null (no limit). */
function optionalCents(v: FormDataEntryValue | null): number | null {
  const text = String(v ?? '').trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

export async function savePartnerPackageAction(packageId: number | null, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const days = String(form.get('durationDays') ?? '').trim();
  const body = {
    name: String(form.get('name') ?? '').trim().slice(0, 60),
    description: String(form.get('description') ?? '').trim().slice(0, 500) || undefined,
    investmentCents: Math.round(Number(form.get('investment') ?? 0) * 100),
    ownershipPercent: Math.round(Number(form.get('ownershipPercent') ?? 0) * 100) / 100,
    capitalReturnable: form.get('capitalReturnable') !== 'no',
    maxDailyEarningsCents: optionalCents(form.get('maxDailyEarnings')),
    durationDays: days ? Math.round(Number(days)) : null,
    active: packageId ? form.get('active') === 'on' : true,
    sortOrder: Math.max(0, Math.round(Number(form.get('sortOrder') ?? 0) || 0)),
  };
  try {
    await apiRequest(packageId ? `/partner-investments/packages/${id(packageId)}` : '/partner-investments/packages', { method: packageId ? 'PATCH' : 'POST', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the package') };
  }
  revalidatePath('/partner-investments');
  return { ok: `${body.name} saved.` };
}

export async function deletePartnerPackageAction(packageId: number) {
  await apiRequest(`/partner-investments/packages/${id(packageId)}`, { method: 'DELETE' });
  revalidatePath('/partner-investments');
}

export async function savePartnerRulesAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const body = {
    earningsWithdrawalsPerMonth: Math.round(Number(form.get('earningsWithdrawalsPerMonth') ?? 1)),
    capitalLockMonths: Math.round(Number(form.get('capitalLockMonths') ?? 0)),
    capitalNoticeDays: Math.round(Number(form.get('capitalNoticeDays') ?? 0)),
    minWithdrawalCents: Math.round(Number(form.get('minWithdrawal') ?? 0) * 100),
    earningsWithdrawalDay: Math.max(0, Math.min(28, Math.round(Number(form.get('earningsWithdrawalDay') ?? 24)))),
    approverEmail: String(form.get('approverEmail') ?? '').trim().toLowerCase().slice(0, 200) || 'betprostar@gmail.com',
  };
  try {
    await apiRequest('/partner-investments/rules', { method: 'PUT', body });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the rules') };
  }
  revalidatePath('/partner-investments');
  return { ok: 'Withdrawal rules saved.' };
}

export async function runPartnerEarningsAction(_prev: SimpleState, _form: FormData): Promise<SimpleState> {
  try {
    const r = await apiRequest<{ added: number }>('/partner-investments/run-earnings', { method: 'POST' });
    revalidatePath('/partner-investments');
    return { ok: r.added ? `${r.added} month${r.added === 1 ? '' : 's'} of earnings worked out.` : 'Nothing new: every finished month is already worked out.' };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not work out the earnings') };
  }
}

export async function payPartnerWithdrawalAction(withdrawalId: number, _prev?: SimpleState): Promise<SimpleState> {
  try {
    await apiRequest(`/partner-investments/withdrawals/${id(withdrawalId)}/paid`, { method: 'POST' });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not mark it paid') };
  }
  revalidatePath('/partner-investments');
  revalidatePath('/revenue-share');
  return { ok: 'Marked paid.' };
}

export async function rejectPartnerWithdrawalAction(withdrawalId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  try {
    await apiRequest(`/partner-investments/withdrawals/${id(withdrawalId)}/reject`, { method: 'POST', body: { reason: String(form.get('reason') ?? '').trim().slice(0, 300) } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not reject the request') };
  }
  revalidatePath('/partner-investments');
  revalidatePath('/revenue-share');
  return { ok: 'Rejected. The partner was told why.' };
}

export async function approvePartnerRequestAction(enquiryId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const amount = String(form.get('investment') ?? '').trim();
  let r: { renewed: boolean; linked: boolean };
  try {
    r = await apiRequest<{ renewed: boolean; linked: boolean }>(`/partner-investments/requests/${id(enquiryId)}/approve`, {
      method: 'POST',
      body: { confirmed: form.get('confirmed') === 'on', investmentCents: amount ? Math.round(Number(amount) * 100) : undefined },
    });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not approve the request') };
  }
  revalidatePath('/partner-requests');
  revalidatePath('/finance');
  // The request leaves the list, so the result is shown at the top of the page.
  redirect(`/partner-investments?approved=${r.renewed ? 'renewed' : 'added'}${r.linked ? '' : '&unlinked=1'}`);
}

/** Open (or start) the support chat with a player and go to it, to message them. */
export async function messagePlayerAction(playerId: number): Promise<void> {
  const r = await apiRequest<{ conversationId: number }>(`/chat/players/${id(playerId)}/support`, { method: 'POST', body: {} });
  redirect(`/support/${id(r.conversationId)}`);
}

/** Add sign-ups to (or take them off) an agent's count. Kept in the audit log; the agent is not told. */
export async function adjustAgentSignupsAction(agentId: number, _prev: SimpleState, form: FormData): Promise<SimpleState> {
  const n = Math.trunc(Number(form.get('count') ?? 0));
  const direction = form.get('direction') === 'subtract' ? -1 : 1;
  const reason = String(form.get('reason') ?? '').trim().slice(0, 300);
  if (!Number.isFinite(n) || n < 1 || n > 100_000) return { error: 'Type how many sign-ups, e.g. 5' };
  if (reason.length < 3) return { error: 'Write a short reason (kept in the audit log)' };
  try {
    const r = await apiRequest<{ signups: number; changed: number }>(`/agents/${id(agentId)}/signups`, { method: 'POST', body: { delta: direction * n, reason } });
    revalidatePath('/agents');
    return { ok: `Saved: ${r.changed > 0 ? '+' : ''}${r.changed}. Sign-ups now ${r.signups}.` };
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not change the sign-ups') };
  }
}

/** Remove one manual change (money or sign-ups) of an agent, as if it was never made. */
export async function removeAgentChangeAction(agentId: number, kind: 'money' | 'signups', changeId: number): Promise<void> {
  const base = `/agents/${id(agentId)}/changes`;
  let msg: string;
  try {
    await apiRequest(`/agents/${id(agentId)}/manual-changes/${kind === 'money' ? 'money' : 'signups'}/${id(changeId)}`, { method: 'DELETE' });
    msg = `?ok=${encodeURIComponent('Removed. It no longer counts anywhere.')}`;
  } catch (err) {
    unstable_rethrow(err);
    msg = `?error=${encodeURIComponent(errorMessage(err, 'Could not remove it'))}`;
  }
  revalidatePath('/agents');
  revalidatePath(base);
  redirect(base + msg);
}

export async function saveGeoLockAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const countries = String(form.get('countries') ?? '').split(',').map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)).slice(0, 300);
  try {
    await apiRequest('/geo-lock', { method: 'PUT', body: { enabled: form.get('enabled') === '1', countries, allowUnknown: form.get('allowUnknown') === '1' } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the countries') };
  }
  revalidatePath('/countries');
  return { ok: 'Saved. It applies to visitors within seconds.' };
}

export async function refreshGeoDatabaseAction(): Promise<SimpleState> {
  try {
    await apiRequest('/geo-lock/refresh', { method: 'POST', body: {} });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not update the country database') };
  }
  revalidatePath('/countries');
  return { ok: 'Updated.' };
}

export async function saveOwnAviatorAction(_prev: SimpleState, form: FormData): Promise<SimpleState> {
  const s = (k: string) => String(form.get(k) ?? '').trim();
  try {
    await apiRequest('/aviator/settings', {
      method: 'PUT',
      body: {
        enabled: form.get('enabled') === 'on',
        chat_enabled: form.get('chat_enabled') === 'on',
        display_name: s('display_name').slice(0, 40),
        house_edge_percent: s('house_edge_percent'),
        min_bet: s('min_bet'),
        max_bet: s('max_bet'),
        max_win: s('max_win'),
        max_multiplier: s('max_multiplier'),
        round_stake_limit: s('round_stake_limit'),
        betting_seconds: Math.round(Number(s('betting_seconds'))),
      },
    });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not save the Aviator settings') };
  }
  revalidatePath('/aviator');
  return { ok: 'Saved. The new house edge and limits apply from the next round.' };
}

export async function setOwnAviatorVisibleAction(visible: boolean): Promise<SimpleState> {
  try {
    await apiRequest('/aviator/visible', { method: 'PUT', body: { visible } });
  } catch (err) {
    unstable_rethrow(err);
    return { error: errorMessage(err, 'Could not change it') };
  }
  revalidatePath('/aviator');
  return { ok: visible ? 'The game is on the website.' : 'The game is hidden from the website.' };
}

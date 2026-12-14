'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';
import type { PaymentMethod } from '@betpro/shared';

export interface DepositView {
  id: number;
  method: PaymentMethod;
  amountCents: number;
  status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired';
  reference: string;
  redirectUrl: string | null;
  instructions: string | null;
  authCode: string | null;
  authExpires: string | null;
  error: string | null;
}
export interface WithdrawalView {
  id: number;
  fullName: string;
  ecocashNumber: string;
  /** What is sent to EcoCash (after any fee). */
  amountCents: number;
  feeCents: number;
  forfeitedCents: number;
  status: 'pending' | 'paid' | 'rejected';
  note: string | null;
  createdAt: string;
}

type Result<T> = { ok: true; data: T } | { ok: false; message: string; needsLogin?: boolean };
const fail = (r: { status: number; message: string }) => ({ ok: false as const, message: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message, needsLogin: r.status === 401 });

export async function startDepositAction(input: { method: PaymentMethod; amountUsd: number; phone?: string }): Promise<Result<DepositView>> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to deposit.', needsLogin: true };
  const r = await apiCall<DepositView>('/payments/deposits', {
    method: 'POST',
    token,
    body: { method: input.method, amountUsd: Math.round(Number(input.amountUsd) * 100) / 100, ...(input.phone ? { phone: String(input.phone).slice(0, 40) } : {}) },
  });
  return r.ok ? { ok: true, data: r.data } : fail(r);
}

export async function depositStatusAction(id: number): Promise<Result<DepositView>> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in again.', needsLogin: true };
  const r = await apiCall<DepositView>(`/payments/deposits/${Math.trunc(id)}`, { token });
  if (r.ok && r.data.status === 'paid') revalidatePath('/', 'layout'); // new balance in the header
  return r.ok ? { ok: true, data: r.data } : fail(r);
}

export async function withdrawAction(input: { fullName: string; ecocash: string; amountUsd: number; clientRequestId: string; cancelBonus?: boolean; acceptTerms?: boolean }): Promise<Result<WithdrawalView>> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to withdraw.', needsLogin: true };
  const r = await apiCall<WithdrawalView>('/payments/withdrawals', {
    method: 'POST',
    token,
    body: { fullName: String(input.fullName).slice(0, 100), ecocash: String(input.ecocash).slice(0, 40), amountUsd: Math.round(Number(input.amountUsd) * 100) / 100, clientRequestId: String(input.clientRequestId).slice(0, 64), ...(input.cancelBonus ? { cancelBonus: true } : {}), ...(input.acceptTerms ? { acceptTerms: true } : {}) },
  });
  if (r.ok) revalidatePath('/', 'layout');
  return r.ok ? { ok: true, data: r.data } : fail(r);
}

export interface WithdrawalCheck {
  depositsCents: number;
  stakedCents: number;
  neededCents: number;
  leftToBetCents: number;
  feePercent: number;
  turnoverPercent: number;
  freeBets: number;
  freeBetsCents: number;
  freeBetWinningsCents: number;
  availableCents: number;
}

export async function withdrawalCheckAction(): Promise<WithdrawalCheck | null> {
  const token = await getToken();
  if (!token) return null;
  const r = await apiCall<WithdrawalCheck>('/payments/withdrawal-check', { token });
  return r.ok ? r.data : null;
}

export async function myWithdrawalsAction(): Promise<WithdrawalView[]> {
  const token = await getToken();
  if (!token) return [];
  const r = await apiCall<WithdrawalView[]>('/payments/withdrawals', { token });
  return r.ok ? r.data : [];
}

export interface ManualDepositView {
  id: number;
  amountCents: number;
  reference: string;
  senderPhone: string;
  status: 'pending' | 'approved' | 'rejected';
  creditedEarly: boolean;
  lockedCents: number;
  reversedCents: number;
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
}
export interface ManualDepositInfo {
  enabled: boolean;
  number: string | null;
  accountName: string | null;
  minCents: number;
  maxCents: number;
  lockedCents: number;
  deposits: ManualDepositView[];
}

export async function submitManualDepositAction(input: { amountUsd: number; senderPhone: string; reference: string; smsText: string; clientRequestId: string }): Promise<Result<ManualDepositView>> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to deposit.', needsLogin: true };
  const r = await apiCall<ManualDepositView>('/manual-deposits', {
    method: 'POST',
    token,
    body: {
      amountUsd: Math.round(Number(input.amountUsd) * 100) / 100,
      senderPhone: String(input.senderPhone).slice(0, 20),
      reference: String(input.reference).slice(0, 60),
      smsText: String(input.smsText).slice(0, 1000),
      clientRequestId: String(input.clientRequestId).slice(0, 64),
    },
  });
  if (r.ok) revalidatePath('/', 'layout'); // new balance in the header
  return r.ok ? { ok: true, data: r.data } : fail(r);
}

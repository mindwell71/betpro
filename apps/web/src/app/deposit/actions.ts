'use server';

import { revalidatePath } from 'next/cache';
import { apiCall, getToken } from '@/lib/auth';
import type { PaymentMethod } from '@betpro/shared';

export interface DepositView {
  id: number;
  method: PaymentMethod;
  /** US dollars added to the balance. */
  amountCents: number;
  currency: 'USD' | 'ZWG';
  /** What the player pays: ZiG for ZiG deposits, else the same as amountCents. */
  chargedCents: number;
  zigPerUsd: number | null;
  status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired';
  reference: string;
  redirectUrl: string | null;
  authCode: string | null;
  /** InnBucks QR code (base64 PNG). */
  qrCode: string | null;
  error: string | null;
}
export interface WithdrawalView {
  id: number;
  fullName: string;
  ecocashNumber: string;
  /** What is sent to EcoCash (after any fee). */
  amountCents: number;
  /** Paid: what was actually sent (the rest went back to the balance). */
  sentCents?: number | null;
  feeCents: number;
  forfeitedCents: number;
  status: 'pending' | 'paid' | 'rejected';
  note: string | null;
  createdAt: string;
}

type Result<T> = { ok: true; data: T } | { ok: false; message: string; needsLogin?: boolean };
const fail = (r: { status: number; message: string }) => ({ ok: false as const, message: r.status === 401 ? 'Your session has ended. Please log in again.' : r.message, needsLogin: r.status === 401 });

export async function startDepositAction(input: { method: PaymentMethod; amountUsd: number; phone?: string; currency?: 'USD' | 'ZWG' }): Promise<Result<DepositView>> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to deposit.', needsLogin: true };
  const r = await apiCall<DepositView>('/payments/deposits', {
    method: 'POST',
    token,
    body: { method: input.method, amountUsd: Math.round(Number(input.amountUsd) * 100) / 100, ...(input.phone ? { phone: String(input.phone).slice(0, 40) } : {}), ...(input.currency === 'ZWG' ? { currency: 'ZWG' } : {}) },
  });
  return r.ok ? { ok: true, data: r.data } : fail(r);
}

/** The player cancels a waiting deposit (no PIN prompt arrived). A late payment is still added. */
export async function cancelDepositAction(id: number): Promise<Result<DepositView>> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in again.', needsLogin: true };
  const r = await apiCall<DepositView>(`/payments/deposits/${Math.trunc(id)}/cancel`, { method: 'POST', token });
  if (r.ok && r.data.status === 'paid') revalidatePath('/', 'layout');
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
  /** Bonus balance that a withdrawal cancels. */
  bonusCents?: number;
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


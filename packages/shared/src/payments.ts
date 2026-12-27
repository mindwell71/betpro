import { z } from 'zod';
import { normalizePhone } from './phone';

export const PAYMENT_METHODS = ['ecocash', 'onemoney', 'innbucks', 'card'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_INFO: Record<PaymentMethod, { name: string; short: string; speed: string; mobile: boolean }> = {
  ecocash: { name: 'EcoCash', short: 'EC', speed: 'Instant', mobile: true },
  onemoney: { name: 'OneMoney', short: 'OM', speed: 'Instant', mobile: true },
  innbucks: { name: 'InnBucks', short: 'IB', speed: 'Instant', mobile: true },
  card: { name: 'Visa / Mastercard', short: '••', speed: '1–2 min', mobile: false },
};

/** Zimbabwe mobile prefixes per network (after +263): Econet 77/78/79 (EcoCash), NetOne 71 (OneMoney). */
const PREFIXES: Partial<Record<PaymentMethod, string[]>> = { ecocash: ['77', '78', '79'], onemoney: ['71'] };

/**
 * A Zimbabwe mobile money number from what the player typed ("0771 234 567" or "+263 77 123 4567"),
 * checked against the network of the method. `local` is the 07… form.
 */
export function mobileMoneyNumber(input: string, method: PaymentMethod): { e164: string; local: string } | null {
  const p = normalizePhone(input, 'ZW');
  if (!p || p.country !== 'ZW') return null;
  const national = p.e164.slice(4); // after +263
  const prefixes = PREFIXES[method];
  if (prefixes && !prefixes.some((x) => national.startsWith(x))) return null;
  return { e164: p.e164, local: `0${national}` };
}

export const QUICK_AMOUNTS_USD = [10, 25, 50, 100, 250, 500] as const;

const usd = z.number().positive().max(100_000).multipleOf(0.01);
export const depositRequestSchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  amountUsd: usd,
  phone: z.string().trim().max(40).optional(),
  /** 'ZWG': the amount is in ZiG and is turned into US dollars at the admin's rate when paid. */
  currency: z.enum(['USD', 'ZWG']).optional(),
});

/** ZiG cents → US cents at `zigPerUsdMilli` (32 000 = ZiG 32 per $1), rounded down so the company never pays more. */
export function zigToUsdCents(zigCents: number, zigPerUsdMilli: number): number {
  if (zigPerUsdMilli <= 0) return 0;
  return Math.floor((zigCents * 1000) / zigPerUsdMilli);
}

/** US cents → ZiG cents at the rate, rounded up (the ZiG a player must pay to get at least that many dollars). */
export function usdToZigCents(usdCents: number, zigPerUsdMilli: number): number {
  return Math.ceil((usdCents * zigPerUsdMilli) / 1000);
}

/** "ZiG 320.00" */
export function formatZig(cents: number): string {
  return `ZiG ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export const withdrawalRequestSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(3, 'Enter your full name as registered on EcoCash')
    .max(100)
    .regex(/^[\p{L}][\p{L} .'-]*$/u, 'Use letters only'),
  ecocash: z.string().trim().min(9).max(40),
  amountUsd: usd,
  clientRequestId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  /** The player agreed that an unfinished wagering bonus is cancelled. */
  cancelBonus: z.boolean().optional(),
  /** The player agreed to the withdrawal fee and/or losing free bets and their winnings. */
  acceptTerms: z.boolean().optional(),
});

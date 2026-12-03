import { z } from 'zod';

/**
 * Anti-fraud rules staff can tune in the admin panel. Each rule has an action:
 * - off: not checked
 * - flag: an alert for staff to review, nothing else happens
 * - freeze: the player can still log in and see their account, but cannot bet, withdraw or claim promotions
 * - suspend: the player is signed out and cannot log in
 */
export const FRAUD_ACTIONS = ['off', 'flag', 'freeze', 'suspend'] as const;
export type FraudAction = (typeof FRAUD_ACTIONS)[number];
const action = z.enum(FRAUD_ACTIONS);

export const fraudSettingsSchema = z.object({
  enabled: z.boolean(),
  /** Several accounts created from the same network address in a short time. */
  multiAccount: z.object({ action, maxAccountsPerIp: z.number().int().min(1).max(100), windowHours: z.number().int().min(1).max(720) }),
  /** The same EcoCash number used for withdrawals by different accounts. */
  sharedWithdrawalNumber: z.object({ action }),
  /** Withdrawing a deposit without really betting it (stakes since the last deposit below this % of it). */
  quickWithdrawal: z.object({ action, minStakePercent: z.number().int().min(1).max(1000) }),
  /** Too many tickets in one minute (bots, scripts). */
  betVelocity: z.object({ action, maxTicketsPerMinute: z.number().int().min(2).max(500) }),
  /** Claiming the same promotion from several accounts on one network address. */
  promoAbuse: z.object({ action }),
});
export type FraudSettings = z.infer<typeof fraudSettingsSchema>;
export type FraudRule = Exclude<keyof FraudSettings, 'enabled'>;

export const DEFAULT_FRAUD_SETTINGS: FraudSettings = {
  enabled: true,
  // Mobile networks put many people behind one address, so network rules only flag by default.
  multiAccount: { action: 'flag', maxAccountsPerIp: 5, windowHours: 24 },
  sharedWithdrawalNumber: { action: 'freeze' },
  quickWithdrawal: { action: 'flag', minStakePercent: 100 },
  betVelocity: { action: 'freeze', maxTicketsPerMinute: 20 },
  promoAbuse: { action: 'flag' },
};

export const FRAUD_RULE_NAMES: Record<FraudRule, string> = {
  multiAccount: 'Many accounts from one network',
  sharedWithdrawalNumber: 'EcoCash number shared by accounts',
  quickWithdrawal: 'Withdrawal without betting the deposit',
  betVelocity: 'Too many tickets per minute',
  promoAbuse: 'Same promotion claimed on one network',
};

/** Stored settings merged over the defaults; anything invalid falls back to the defaults. */
export function readFraudSettings(stored: unknown): FraudSettings {
  if (!stored || typeof stored !== 'object') return DEFAULT_FRAUD_SETTINGS;
  const s = stored as Partial<Record<keyof FraudSettings, unknown>>;
  const merged = { ...DEFAULT_FRAUD_SETTINGS } as Record<string, unknown>;
  for (const k of Object.keys(DEFAULT_FRAUD_SETTINGS) as (keyof FraudSettings)[]) {
    const def = DEFAULT_FRAUD_SETTINGS[k];
    merged[k] = typeof def === 'object' && s[k] && typeof s[k] === 'object' ? { ...def, ...(s[k] as object) } : (s[k] ?? def);
  }
  const r = fraudSettingsSchema.safeParse(merged);
  return r.success ? r.data : DEFAULT_FRAUD_SETTINGS;
}

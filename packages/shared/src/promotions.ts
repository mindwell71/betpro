import { z } from 'zod';
import { formatUsd } from './commission';

/**
 * Promotion rules configured by staff, and the maths that turns them into rewards.
 * Money in US cents, percentages in basis points (1000 = 10%).
 */

const cents = z.number().int().min(0).max(100_000_000);
const bp = z.number().int().min(1).max(10_000);

/** How a reward is paid: real balance, or a free bet. */
const rewardSchema = z.object({
  reward: z.enum(['cash', 'free_bet']),
  /** Free bets only: minimum combined odds (× 1000) and days until it expires. */
  freeBetMinOddsMilli: z.number().int().min(1000).max(100_000).default(1000),
  freeBetExpiryDays: z.number().int().min(1).max(365).default(7),
});

export const depositRulesSchema = rewardSchema.extend({
  firstDepositOnly: z.boolean(),
  percentBp: bp,
  maxBonusCents: cents.min(1),
  minDepositCents: cents.default(0),
});

export const cashbackRulesSchema = rewardSchema.extend({
  period: z.enum(['daily', 'weekly']),
  percentBp: bp,
  minLossCents: cents.default(0),
  maxCashbackCents: cents.min(1),
});

export const bigFridayRulesSchema = rewardSchema.extend({
  minStakeCents: cents.min(1),
  mode: z.enum(['fixed', 'percent']),
  /** fixed mode */
  amountCents: cents.default(0),
  /** percent mode: % of the player's Friday stakes */
  percentBp: z.number().int().min(0).max(10_000).default(0),
  maxRewardCents: cents.min(1),
});

export type DepositRules = z.infer<typeof depositRulesSchema>;
export type CashbackRules = z.infer<typeof cashbackRulesSchema>;
export type BigFridayRules = z.infer<typeof bigFridayRulesSchema>;
export type PromotionType = 'deposit' | 'cashback' | 'big_friday';

export const PROMOTION_RULES = { deposit: depositRulesSchema, cashback: cashbackRulesSchema, big_friday: bigFridayRulesSchema } as const;

const pct = (b: number) => `${(b / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

/** Reward rounded down to the cent, never above the cap. */
export const percentCapped = (baseCents: number, percentBp: number, capCents: number) =>
  Math.max(0, Math.min(Math.floor((Math.max(0, baseCents) * percentBp) / 10_000), capCents));

export function depositBonus(r: DepositRules, depositCents: number, isFirstDeposit: boolean): number {
  if (r.firstDepositOnly && !isFirstDeposit) return 0;
  if (depositCents < r.minDepositCents) return 0;
  return percentCapped(depositCents, r.percentBp, r.maxBonusCents);
}

/** Net loss = stakes − what was paid back, on settled cash tickets. Nothing if the player won overall. */
export function cashbackAmount(r: CashbackRules, netLossCents: number): number {
  if (netLossCents <= 0 || netLossCents < r.minLossCents) return 0;
  return percentCapped(netLossCents, r.percentBp, r.maxCashbackCents);
}

export function bigFridayReward(r: BigFridayRules, fridayStakeCents: number): number {
  if (fridayStakeCents < r.minStakeCents) return 0;
  const raw = r.mode === 'fixed' ? r.amountCents : Math.floor((fridayStakeCents * r.percentBp) / 10_000);
  return Math.max(0, Math.min(raw, r.maxRewardCents));
}

const rewardText = (r: z.infer<typeof rewardSchema>) =>
  r.reward === 'cash'
    ? 'paid to your bonus account'
    : `as a free bet${r.freeBetMinOddsMilli > 1000 ? ` (min odds ${(r.freeBetMinOddsMilli / 1000).toFixed(2)})` : ''}, valid ${r.freeBetExpiryDays} days`;

/** Plain-English summary of a promotion's rules for players and staff. */
export function describePromotion(type: PromotionType, rules: unknown): string {
  switch (type) {
    case 'deposit': {
      const r = depositRulesSchema.parse(rules);
      return `${pct(r.percentBp)} bonus on your ${r.firstDepositOnly ? 'first ' : ''}deposit up to ${formatUsd(r.maxBonusCents)}${r.minDepositCents ? ` (min deposit ${formatUsd(r.minDepositCents)})` : ''}, ${rewardText(r)}.`;
    }
    case 'cashback': {
      const r = cashbackRulesSchema.parse(rules);
      return `${pct(r.percentBp)} of your ${r.period === 'daily' ? 'daily' : 'weekly'} net losses back, up to ${formatUsd(r.maxCashbackCents)}${r.minLossCents ? ` (min loss ${formatUsd(r.minLossCents)})` : ''}, ${rewardText(r)}.`;
    }
    case 'big_friday': {
      const r = bigFridayRulesSchema.parse(rules);
      const what = r.mode === 'fixed' ? formatUsd(r.amountCents) : `${pct(r.percentBp)} of your Friday stakes (up to ${formatUsd(r.maxRewardCents)})`;
      return `Stake ${formatUsd(r.minStakeCents)} or more on Friday and get ${what}, ${rewardText(r)}.`;
    }
  }
}

/* ---------------- free bets ---------------- */

/**
 * Winning free-bet ticket: the stake was never the player's money, so it is not returned.
 * The player receives the net winnings (gross − stake) minus BetProStar's commission on them.
 */
export function splitFreeBetWinnings(stakeCents: number, grossCents: number, commissionBp: number) {
  const net = Math.max(0, grossCents - stakeCents);
  const commission = Math.floor((net * commissionBp) / 10_000);
  return { grossCents, netWinningsCents: net, commissionCents: commission, payoutCents: net - commission };
}

/* ---------------- agent competitions ---------------- */

export const COMPETITION_METRICS = ['signups', 'first_deposits', 'deposit_volume', 'stake_volume'] as const;
export type CompetitionMetric = (typeof COMPETITION_METRICS)[number];

export const METRIC_LABELS: Record<CompetitionMetric, string> = {
  signups: 'Verified sign-ups',
  first_deposits: 'Customers who made a first deposit',
  deposit_volume: 'Customers’ deposits ($)',
  stake_volume: 'Customers’ stakes ($)',
};

export const isMoneyMetric = (m: CompetitionMetric) => m === 'deposit_volume' || m === 'stake_volume';

export const competitionTiersSchema = z
  .array(z.object({ target: z.number().int().min(1).max(1_000_000_000), rewardCents: cents.min(1) }))
  .min(1)
  .max(5)
  .refine((t) => t.every((x, i) => i === 0 || x.target > t[i - 1]!.target), 'Targets must increase from one level to the next');

export type CompetitionTier = { target: number; rewardCents: number };

/** Tiers an agent has reached with this progress (each tier's bonus is paid once). */
export const reachedTiers = (tiers: CompetitionTier[], progress: number) => tiers.map((t, i) => ({ ...t, level: i + 1 })).filter((t) => progress >= t.target);

/**
 * Loyalty rewards set by staff:
 * - VIP levels: each Monday, players get cashback on what they staked with their own money in the
 *   week before (Monday–Sunday), at the % of the level that week's stakes reached.
 * - Daily streak: a player who places a real-money ticket on several days in a row gets a free bet
 *   each day; the amount grows with the streak.
 */
import { formatUsd } from './commission';

export interface VipLevel {
  name: string;
  /** Own-money stakes in the week needed for this level (US cents). */
  minWeeklyStakeCents: number;
  /** Cashback on that week's stakes, basis points (100 = 1%). */
  cashbackBp: number;
  /** Most cashback one player gets in a week at this level (0 = no limit). */
  maxCashbackCents: number;
}

export interface RewardSettings {
  vip: {
    enabled: boolean;
    /** Cashback paid as money in the main wallet, or as a free bet. */
    reward: 'cash' | 'free_bet';
    freeBetMinOddsMilli: number;
    freeBetExpiryDays: number;
    /** Sorted by minWeeklyStakeCents. Below the first level: no cashback. */
    levels: VipLevel[];
  };
  streak: {
    enabled: boolean;
    /** A day counts when the player places a real-money ticket of at least this stake. */
    minStakeCents: number;
    /** Free bet for day 1, 2, 3… of the streak (US cents, 0 = nothing that day). After the last day the last amount repeats. */
    dayRewardsCents: number[];
    freeBetMinOddsMilli: number;
    freeBetExpiryDays: number;
  };
}

export const DEFAULT_REWARD_SETTINGS: RewardSettings = {
  vip: {
    enabled: false,
    reward: 'cash',
    freeBetMinOddsMilli: 1500,
    freeBetExpiryDays: 3,
    levels: [
      { name: 'Bronze', minWeeklyStakeCents: 1_000, cashbackBp: 50, maxCashbackCents: 500 },
      { name: 'Silver', minWeeklyStakeCents: 10_000, cashbackBp: 100, maxCashbackCents: 2_000 },
      { name: 'Gold', minWeeklyStakeCents: 50_000, cashbackBp: 150, maxCashbackCents: 5_000 },
      { name: 'Platinum', minWeeklyStakeCents: 200_000, cashbackBp: 200, maxCashbackCents: 15_000 },
    ],
  },
  streak: {
    enabled: false,
    minStakeCents: 50,
    dayRewardsCents: [0, 10, 20, 30, 50, 50, 100],
    freeBetMinOddsMilli: 1500,
    freeBetExpiryDays: 2,
  },
};

/** Problems with staff-entered settings, or null. */
export function rewardSettingsProblem(s: RewardSettings): string | null {
  const levels = s.vip.levels;
  if (levels.length < 1) return 'Add at least one VIP level';
  if (levels.length > 10) return 'At most 10 VIP levels';
  for (let i = 0; i < levels.length; i++) {
    const l = levels[i]!;
    if (!l.name.trim()) return `VIP level ${i + 1} needs a name`;
    if (![l.minWeeklyStakeCents, l.cashbackBp, l.maxCashbackCents].every((n) => Number.isSafeInteger(n) && n >= 0)) return `VIP level ${i + 1}: numbers must be 0 or more`;
    if (l.minWeeklyStakeCents < 1) return `VIP level ${i + 1}: weekly stakes must be at least $0.01`;
    if (l.cashbackBp > 2_000) return `VIP level ${i + 1}: cashback can't be over 20%`;
    const next = levels[i + 1];
    if (next && next.minWeeklyStakeCents <= l.minWeeklyStakeCents) return `VIP level ${i + 2} must need more weekly stakes than level ${i + 1}`;
  }
  const d = s.streak.dayRewardsCents;
  if (d.length < 1 || d.length > 14) return 'The streak needs 1 to 14 days';
  if (!d.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 100_000)) return 'Each streak reward must be $0 to $1,000';
  for (const [label, v] of [['VIP', s.vip], ['Streak', s.streak]] as const) {
    if (!Number.isSafeInteger(v.freeBetMinOddsMilli) || v.freeBetMinOddsMilli < 1000 || v.freeBetMinOddsMilli > 1_000_000) return `${label} free bet minimum odds must be 1.00 or more`;
    if (!Number.isSafeInteger(v.freeBetExpiryDays) || v.freeBetExpiryDays < 1 || v.freeBetExpiryDays > 60) return `${label} free bets must last 1 to 60 days`;
  }
  if (!Number.isSafeInteger(s.streak.minStakeCents) || s.streak.minStakeCents < 1) return 'The streak minimum stake must be at least $0.01';
  return null;
}

/** The VIP level (0-based) reached with these weekly stakes, or -1 below the first level. */
export function vipLevelIndex(levels: VipLevel[], stakesCents: number): number {
  let idx = -1;
  levels.forEach((l, i) => {
    if (stakesCents >= l.minWeeklyStakeCents) idx = i;
  });
  return idx;
}

/** Cashback for a week's stakes at that level (rounded down to the cent, capped). */
export function vipCashbackCents(level: VipLevel, stakesCents: number): number {
  const raw = Math.floor((stakesCents * level.cashbackBp) / 10_000);
  return level.maxCashbackCents > 0 ? Math.min(raw, level.maxCashbackCents) : raw;
}

/** The free bet for this day of a streak (1-based); after the last configured day, the last amount repeats. */
export function streakRewardCents(dayRewardsCents: number[], streakDay: number): number {
  if (!dayRewardsCents.length || streakDay < 1) return 0;
  return dayRewardsCents[Math.min(streakDay, dayRewardsCents.length) - 1]!;
}

export const describeVipLevel = (l: VipLevel) =>
  `${formatUsd(l.minWeeklyStakeCents)}+ staked in a week: ${(l.cashbackBp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}% cashback${l.maxCashbackCents ? ` (up to ${formatUsd(l.maxCashbackCents)})` : ''}`;

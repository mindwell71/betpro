import { describe, expect, it } from 'vitest';
import {
  bigFridayReward,
  bigFridayRulesSchema,
  cashbackAmount,
  cashbackRulesSchema,
  competitionTiersSchema,
  depositBonus,
  depositFreeBets,
  depositFrequency,
  depositRulesSchema,
  depositLevelsProblem,
  describePromotion,
  reachedTiers,
  splitFreeBetWinnings,
} from './promotions';

const deposit = depositRulesSchema.parse({ reward: 'cash', firstDepositOnly: true, percentBp: 10_000, maxBonusCents: 2000, minDepositCents: 500 });
const cashback = cashbackRulesSchema.parse({ reward: 'free_bet', period: 'weekly', percentBp: 1000, minLossCents: 1000, maxCashbackCents: 5000 });
const friday = bigFridayRulesSchema.parse({ reward: 'free_bet', minStakeCents: 2000, mode: 'fixed', amountCents: 500, maxRewardCents: 500 });

describe('deposit bonus', () => {
  it('100% up to $20 on the first deposit (min $5)', () => {
    expect(depositBonus(deposit, 1000, true)).toBe(1000);
    expect(depositBonus(deposit, 5000, true)).toBe(2000); // capped
    expect(depositBonus(deposit, 400, true)).toBe(0); // below minimum
    expect(depositBonus(deposit, 1000, false)).toBe(0); // not the first deposit
    // A deposit range, no cap, and "how often".
    const ranged = depositRulesSchema.parse({ reward: 'cash', frequency: 'daily', percentBp: 50_000, maxBonusCents: 0, minDepositCents: 300, maxDepositCents: 10_000_000, wagering: 2 });
    expect(depositBonus(ranged, 300, false)).toBe(1500); // 500% of $3, any deposit (not only the first)
    expect(depositBonus(ranged, 10_000_001, false)).toBe(0); // above "up to"
    expect(depositBonus({ ...ranged, maxBonusCents: 600 }, 300, false)).toBe(600); // biggest bonus $6
    expect(describePromotion('deposit', ranged)).toContain('once a day');
    expect(describePromotion('deposit', ranged)).toContain('Bet 2× the bonus on sportsbook tickets');
    expect(describePromotion('deposit', { ...ranged, wagering: 0 })).not.toContain('Bet ');
    expect(depositFrequency(deposit)).toBe('first');
  });

  it('deposit bonus levels: each deposit gets the percentage and cap of its level', () => {
    const levels = [
      { fromCents: 100, toCents: 999, percentBp: 5_000, maxBonusCents: 0 },
      { fromCents: 1000, toCents: 4999, percentBp: 10_000, maxBonusCents: 0 },
      { fromCents: 5000, toCents: 0, percentBp: 15_000, maxBonusCents: 10_000 },
    ];
    const r = depositRulesSchema.parse({ reward: 'cash', frequency: 'every', percentBp: 5_000, maxBonusCents: 0, levels });
    expect(depositBonus(r, 50, false)).toBe(0); // below the first level
    expect(depositBonus(r, 500, false)).toBe(250); // $5 → 50%
    expect(depositBonus(r, 999, false)).toBe(499);
    expect(depositBonus(r, 1000, false)).toBe(1000); // $10 → 100%
    expect(depositBonus(r, 5000, false)).toBe(7500); // $50 → 150%
    expect(depositBonus(r, 100_000, false)).toBe(10_000); // capped at $100
    expect(depositLevelsProblem(levels)).toBeNull();
    expect(depositLevelsProblem([levels[1]!, levels[0]!])).toMatch(/Level 2 must start above/);
    expect(depositLevelsProblem([levels[2]!, levels[1]!])).toMatch(/only the last level/);
    expect(describePromotion('deposit', r)).toContain('$1.00–$9.99: 50%');
  });

  it('free-bet levels: each deposit range gives a number of free-bet tickets of a set amount', () => {
    const levels = [
      { fromCents: 100, toCents: 999, freeBets: 1, freeBetCents: 50 },
      { fromCents: 1000, toCents: 4999, freeBets: 3, freeBetCents: 100 },
      { fromCents: 5000, toCents: 0, freeBets: 5, freeBetCents: 200 },
    ];
    const r = depositRulesSchema.parse({ reward: 'free_bet', frequency: 'every', percentBp: 10_000, maxBonusCents: 0, levels });
    expect(depositFreeBets(r, 50, false)).toBeNull();
    expect(depositFreeBets(r, 500, false)).toEqual({ count: 1, amountCents: 50 });
    expect(depositFreeBets(r, 2000, false)).toEqual({ count: 3, amountCents: 100 });
    expect(depositFreeBets(r, 100_000, false)).toEqual({ count: 5, amountCents: 200 });
    expect(depositBonus(r, 2000, false)).toBe(300); // total value
    expect(depositLevelsProblem(levels, 'free_bet')).toBeNull();
    expect(depositLevelsProblem([{ fromCents: 100, toCents: 0, freeBets: 0, freeBetCents: 100 }], 'free_bet')).toMatch(/number of free bets/);
    expect(describePromotion('deposit', r)).toContain('$10.00–$49.99: 3 free bets of $1.00');
  });
});

describe('cashback', () => {
  it('10% of net losses, min loss $10, max $50', () => {
    expect(cashbackAmount(cashback, 2500)).toBe(250);
    expect(cashbackAmount(cashback, 900)).toBe(0);
    expect(cashbackAmount(cashback, 100_000)).toBe(5000);
    expect(cashbackAmount(cashback, -500)).toBe(0); // player won overall
  });
});

describe('Big Friday', () => {
  it('fixed reward when the Friday stakes reach the minimum', () => {
    expect(bigFridayReward(friday, 2000)).toBe(500);
    expect(bigFridayReward(friday, 1999)).toBe(0);
  });
  it('percent mode is capped', () => {
    const p = bigFridayRulesSchema.parse({ reward: 'cash', minStakeCents: 1000, mode: 'percent', percentBp: 500, maxRewardCents: 300 });
    expect(bigFridayReward(p, 4000)).toBe(200);
    expect(bigFridayReward(p, 100_000)).toBe(300);
  });
});

describe('free bets', () => {
  it('a winning free bet pays all of the net winnings; the stake is not returned', () => {
    // $5 free bet @ 3.00 → gross $15, net $10 → $10 paid
    expect(splitFreeBetWinnings(500, 1500)).toEqual({ grossCents: 1500, netWinningsCents: 1000, payoutCents: 1000 });
  });
});

describe('descriptions', () => {
  it('explains each promotion in plain words', () => {
    expect(describePromotion('deposit', deposit)).toBe('100% bonus on your first deposit up to $20.00 (min deposit $5.00), paid to your bonus account.');
    expect(describePromotion('cashback', cashback)).toBe('10% of your weekly net losses back, up to $50.00 (min loss $10.00), as a free bet, valid 7 days.');
    expect(describePromotion('big_friday', friday)).toBe('Stake $20.00 or more on Friday and get $5.00, as a free bet, valid 7 days.');
  });
});

describe('agent competition tiers', () => {
  const tiers = competitionTiersSchema.parse([
    { target: 10, rewardCents: 1000 },
    { target: 25, rewardCents: 3000 },
  ]);
  it('lists the levels reached', () => {
    expect(reachedTiers(tiers, 9)).toEqual([]);
    expect(reachedTiers(tiers, 30).map((t) => t.level)).toEqual([1, 2]);
  });
  it('requires increasing targets', () => {
    expect(competitionTiersSchema.safeParse([{ target: 10, rewardCents: 1 }, { target: 5, rewardCents: 1 }]).success).toBe(false);
  });
});

describe('deposit levels shown to players as a table', () => {
  it('free bets by level: rows and short notes', async () => {
    const { promotionLevels } = await import('./promotions');
    const v = promotionLevels('deposit', {
      reward: 'free_bet',
      percentBp: 10000,
      maxBonusCents: 0,
      frequency: 'daily',
      freeBetMinOddsMilli: 1500,
      freeBetExpiryDays: 1,
      levels: [
        { fromCents: 100, toCents: 299, freeBets: 1, freeBetCents: 50 },
        { fromCents: 300, toCents: 0, freeBets: 2, freeBetCents: 100 },
      ],
    });
    expect(v!.rows).toEqual([
      { deposit: '$1.00 – $2.99', reward: '1 free bet of $0.50' },
      { deposit: '$3.00 or more', reward: '2 free bets of $1.00' },
    ]);
    expect(v!.notes).toContain('Once a day');
    expect(v!.notes).toContain('Minimum odds 1.50');
    expect(v!.notes).toContain('Free bets are valid for 1 day');
    expect(promotionLevels('cashback', {})).toBe(null);
  });
});

import { describe, expect, it } from 'vitest';
import { DEFAULT_REWARD_SETTINGS as D, describeVipLevel, rewardSettingsProblem, streakRewardCents, vipCashbackCents, vipLevelIndex } from './rewards';

describe('rewards', () => {
  it('finds the VIP level and the capped cashback', () => {
    const l = D.vip.levels;
    expect(vipLevelIndex(l, 999)).toBe(-1);
    expect(vipLevelIndex(l, 1_000)).toBe(0);
    expect(vipLevelIndex(l, 60_000)).toBe(2);
    expect(vipCashbackCents(l[0]!, 1_999)).toBe(9); // 0.5% of $19.99, rounded down
    expect(vipCashbackCents(l[1]!, 500_000)).toBe(2_000); // capped at $20
    expect(vipCashbackCents({ ...l[1]!, maxCashbackCents: 0 }, 500_000)).toBe(5_000);
    expect(describeVipLevel(l[1]!)).toBe('$100.00+ staked in a week: 1% cashback (up to $20.00)');
  });

  it('streak rewards grow by day and the last one repeats', () => {
    const d = D.streak.dayRewardsCents;
    expect(streakRewardCents(d, 1)).toBe(0);
    expect(streakRewardCents(d, 2)).toBe(10);
    expect(streakRewardCents(d, 7)).toBe(100);
    expect(streakRewardCents(d, 30)).toBe(100);
    expect(streakRewardCents([], 3)).toBe(0);
  });

  it('checks staff settings', () => {
    expect(rewardSettingsProblem(D)).toBeNull();
    const levels = [...D.vip.levels];
    levels[1] = { ...levels[1]!, minWeeklyStakeCents: 500 };
    expect(rewardSettingsProblem({ ...D, vip: { ...D.vip, levels } })).toBe('VIP level 2 must need more weekly stakes than level 1');
    expect(rewardSettingsProblem({ ...D, vip: { ...D.vip, levels: [{ ...D.vip.levels[0]!, cashbackBp: 2_500 }] } })).toBe("VIP level 1: cashback can't be over 20%");
    expect(rewardSettingsProblem({ ...D, streak: { ...D.streak, dayRewardsCents: [] } })).toBe('The streak needs 1 to 14 days');
    expect(rewardSettingsProblem({ ...D, streak: { ...D.streak, freeBetExpiryDays: 0 } })).toBe('Streak free bets must last 1 to 60 days');
  });
});

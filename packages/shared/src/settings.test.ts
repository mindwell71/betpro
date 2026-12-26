import { describe, expect, it } from 'vitest';
import { bettingSettingsSchema, DEFAULT_BETTING_RULES, renderRules, weekdayIn, withdrawalDaysText, type BettingSettings } from './settings';

const S: BettingSettings = {
  bettingEnabled: true, liveBettingEnabled: true, minStakeCents: 50, maxStakeCents: 50_000, maxPayoutCents: 500_000,
  maxSelections: 30, postponedVoidHours: 2, postponedDeductionBp: 4000, liveBetDelaySeconds: 5, liveOddsMaxAgeSeconds: 20,
  liveGoalLockSeconds: 60, liveCutoffMinute: 85, liveRedCardLockSeconds: 60,
  liveLateMarkets: [],
  liveLateCutoffMinute: 88, withdrawalTurnoverBp: 5000, withdrawalFeeBp: 2500, withdrawalForfeitsFreeBets: true, liveBigLeadGoals: 2, liveMinOddsMilli: 1150, cashoutEnabled: true, cashoutMarginBp: 1000, combinedEnabled: true, combinedMarginBp: 500,
  oneLossRefundEnabled: true, oneLossMinOddsMilli: 25_000, oneLossDivisorMilli: 25_000, oneLossMinStakeCents: 100, oneLossMaxRefundCents: 0,
  depositEcocash: true, depositOnemoney: true, depositInnbucks: true, depositCard: true, minDepositCents: 100, maxDepositCents: 100_000, zigDepositsEnabled: false, zigPerUsdMilli: 32_000,
  withdrawalsEnabled: true, withdrawalDays: [0, 1, 2, 3, 4, 5, 6], minWithdrawalCents: 100, maxWithdrawalCents: 50_000,
  freeBetMaxSelections: 30, freeBetMinTotalOddsMilli: 1000, bonusBettingEnabled: true, bonusMinSelections: 3, bonusMaxSelections: 30, bonusMinSelectionOddsMilli: 1200, bonusMinTotalOddsMilli: 3000, bonusMaxWinCents: 10_000, bonusExpiryHours: 6, depositBonusWagering: 3,
  freeSpinsEnabled: true, freeSpinValueCents: 10, freeSpinMaxSpins: 100, freeSpinMaxWinCents: 5000, freeSpinExpiryDays: 3,
};

describe('betting settings', () => {
  it('accepts sane values and rejects min above max', () => {
    expect(bettingSettingsSchema.safeParse(S).success).toBe(true);
    const r = bettingSettingsSchema.safeParse({ ...S, minStakeCents: 60_000 });
    expect(r.success).toBe(false);
    expect(bettingSettingsSchema.safeParse({ ...S, maxPayoutCents: 100 }).success).toBe(false);
  });

  it('fills rule placeholders with the current settings and leaves unknown ones', () => {
    const text = renderRules(DEFAULT_BETTING_RULES, S);
    expect(text).toContain('Minimum stake per ticket: $0.50');
    expect(text).toContain('you receive the full amount: your stake multiplied by the odds');
    expect(text).not.toMatch(/commission|keeps \d+%/i);
    expect(text).not.toMatch(/\{(minStake|maxWin)\}/);
    expect(renderRules('Hi {nope}', S)).toBe('Hi {nope}');
  });

  it('old saved rules that described a company commission are cleaned before players see them', () => {
    const old = [
      '- On a winning ticket you receive your stake back plus {customerShare} of the net winnings (winnings minus stake).',
      '- BetProStar keeps {commission} of the net winnings. Nothing is ever taken from losing tickets or from your stake.',
      '- Example: $10 at odds 3.00 returns $30, net winnings $20. You receive $10 + {customerShare} of $20.',
      "- A winning free bet pays the net winnings (less BetProStar's {commission}); the free bet stake is not returned.",
      "- If a bonus ticket wins, the winnings (without the bonus stake, less BetProStar's {commission}) go to your main balance.",
      '- Our cut is {commission} always.',
    ].join('\n');
    const text = renderRules(old, S);
    expect(text).toBe(
      [
        '- On a winning ticket you receive the full amount: your stake multiplied by the odds.',
        '- BetProStar takes nothing from your winnings, your stake or losing tickets.',
        '- Example: $10 at odds 3.00 pays you $30.',
        '- A winning free bet pays the net winnings; the free bet stake is not returned.',
        '- If a bonus ticket wins, the winnings (without the bonus stake) go to your main balance.',
      ].join('\n'),
    );
  });

  it('the rules explain the one losing match refund with the current numbers', () => {
    const text = renderRules(DEFAULT_BETTING_RULES, S);
    expect(text).toContain('total odds above 25.00 and exactly ONE losing match');
    expect(text).toContain('Refund = (total odds ÷ 25) ÷ the odds of the losing match');
    expect(text).toContain('100 ÷ 25 = 4, then 4 ÷ 2 = $2.00 refund');
    expect(text).toContain('staked at $1.00 or more');
    expect(text).toContain('Largest refund: no limit');
    expect(renderRules(DEFAULT_BETTING_RULES, { ...S, oneLossMaxRefundCents: 5000 })).toContain('Largest refund: $50.00');
    expect(text).not.toMatch(/\{refund\w+\}/);
  });
});

describe('withdrawals', () => {
  it('the rules always say there is no withdrawal fee, even if an old fee is saved', () => {
    const text = renderRules(DEFAULT_BETTING_RULES, { ...S, withdrawalFeeBp: 2500, withdrawalTurnoverBp: 5000 });
    expect(text).toContain('Withdrawals: no withdrawal fee.');
    expect(text).not.toMatch(/25% fee/);
  });
});

describe('withdrawal days', () => {
  it('names the days, Monday first', () => {
    expect(withdrawalDaysText([0, 1, 2, 3, 4, 5, 6])).toBe('every day');
    expect(withdrawalDaysText([5, 1, 3])).toBe('Monday, Wednesday and Friday');
    expect(withdrawalDaysText([0, 6])).toBe('Saturday and Sunday');
    expect(withdrawalDaysText([2])).toBe('Tuesday');
  });
  it('finds the weekday in a time zone', () => {
    // 2026-12-27 23:30 UTC is already Monday 28th in Harare (UTC+2).
    const at = new Date('2026-12-27T23:30:00Z');
    expect(weekdayIn('UTC', at)).toBe(0);
    expect(weekdayIn('Africa/Harare', at)).toBe(1);
  });
  it('needs at least one day', () => {
    expect(bettingSettingsSchema.safeParse({ ...S, withdrawalDays: [] }).success).toBe(false);
  });
});

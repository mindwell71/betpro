import { describe, expect, it } from 'vitest';
import { bettingSettingsSchema, DEFAULT_BETTING_RULES, renderRules, type BettingSettings } from './settings';

const S: BettingSettings = {
  bettingEnabled: true, liveBettingEnabled: true, minStakeCents: 50, maxStakeCents: 50_000, maxPayoutCents: 500_000,
  maxSelections: 30, houseCommissionBp: 4000, postponedVoidHours: 2, liveBetDelaySeconds: 5, liveOddsMaxAgeSeconds: 20,
  liveGoalLockSeconds: 60, liveCutoffMinute: 85, cashoutEnabled: true, cashoutMarginBp: 1000, combinedEnabled: true, combinedMarginBp: 500,
  oneLossRefundEnabled: true, oneLossMinOddsMilli: 25_000, oneLossDivisorMilli: 25_000, oneLossMinStakeCents: 100, oneLossMaxRefundCents: 0,
  depositEcocash: true, depositOnemoney: true, depositInnbucks: true, depositCard: true, minDepositCents: 100, maxDepositCents: 100_000,
  withdrawalsEnabled: true, minWithdrawalCents: 100, maxWithdrawalCents: 50_000,
  bonusBettingEnabled: true, bonusMinSelections: 3, bonusMinSelectionOddsMilli: 1200, bonusMinTotalOddsMilli: 3000, bonusMaxWinCents: 10_000, bonusExpiryDays: 7, depositBonusWagering: 3,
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
    const text = renderRules(DEFAULT_BETTING_RULES, { ...S, houseCommissionBp: 3500 });
    expect(text).toContain('Minimum stake per ticket: $0.50');
    expect(text).toContain('BetProStar keeps 35% of the net winnings');
    expect(text).toContain('plus 65% of the net winnings');
    expect(text).not.toMatch(/\{(minStake|commission|maxWin)\}/);
    expect(renderRules('Hi {nope}', S)).toBe('Hi {nope}');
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

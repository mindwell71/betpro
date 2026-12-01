import { describe, expect, it } from 'vitest';
import { bettingSettingsSchema, DEFAULT_BETTING_RULES, renderRules, type BettingSettings } from './settings';

const S: BettingSettings = {
  bettingEnabled: true, liveBettingEnabled: true, minStakeCents: 50, maxStakeCents: 50_000, maxPayoutCents: 500_000,
  maxSelections: 30, houseCommissionBp: 4000, postponedVoidHours: 2, liveBetDelaySeconds: 5, liveOddsMaxAgeSeconds: 20,
  liveGoalLockSeconds: 60, liveCutoffMinute: 85, cashoutEnabled: true, cashoutMarginBp: 1000, combinedEnabled: true, combinedMarginBp: 500,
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
});

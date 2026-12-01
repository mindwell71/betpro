import { describe, expect, it } from 'vitest';
import { oneLossRefund, type OneLossRules } from './betting';

const RULES: OneLossRules = { enabled: true, minOddsMilli: 25_000, divisorMilli: 25_000, minStakeCents: 100, maxRefundCents: 0 };
const u = (result: 'won' | 'lost' | 'void' | 'pending', odds: number) => ({ result, oddsMilli: Math.round(odds * 1000) });

describe('one losing match refund', () => {
  it('the policy example: total odds 100.00, losing match 2.00 → $2.00, whatever the stake', () => {
    const legs = [u('won', 5), u('won', 10), u('lost', 2)];
    expect(oneLossRefund(legs, 100, false, RULES)).toEqual({ eligible: true, refundCents: 200, totalOddsMilli: 100_000, losingOddsMilli: 2000 });
    expect(oneLossRefund(legs, 5000, false, RULES)).toMatchObject({ refundCents: 200 }); // not multiplied by the stake
  });

  it('rounds down to the cent', () => {
    // 4 × 3 × 3 × 1.5 = 54 → 54 ÷ 25 = 2.16 ÷ 3 = 0.72
    expect(oneLossRefund([u('won', 4), u('won', 3), u('lost', 3), u('won', 1.5)], 100, false, RULES)).toMatchObject({ refundCents: 72 });
    // 26 ÷ 25 ÷ 1.3 = 0.8 → 80c ; 30 ÷ 25 ÷ 1.7 = 0.70588 → 70c
    expect(oneLossRefund([u('won', 20), u('lost', 1.3)], 100, false, RULES)).toMatchObject({ refundCents: 80 });
    expect(oneLossRefund([u('won', 30 / 1.7), u('lost', 1.7)], 100, false, RULES)).toMatchObject({ refundCents: 70 });
  });

  it('total odds must be ABOVE 25.00', () => {
    expect(oneLossRefund([u('won', 12.5), u('lost', 2)], 100, false, RULES)).toEqual({ eligible: false, reason: 'odds_too_low' }); // exactly 25.00
    expect(oneLossRefund([u('won', 12.51), u('lost', 2)], 100, false, RULES)).toMatchObject({ eligible: true });
  });

  it('exactly ONE losing match, and every other match decided', () => {
    expect(oneLossRefund([u('won', 10), u('lost', 2), u('lost', 3)], 100, false, RULES)).toEqual({ eligible: false, reason: 'not_one_loss' });
    expect(oneLossRefund([u('won', 10), u('won', 2), u('won', 3)], 100, false, RULES)).toEqual({ eligible: false, reason: 'not_one_loss' });
    expect(oneLossRefund([u('won', 10), u('lost', 2), u('pending', 3)], 100, false, RULES)).toEqual({ eligible: false, reason: 'pending' });
  });

  it('void matches count as 1.00 in the total odds', () => {
    // 5 × 10 × 2 = 100 with the 4.00 void → still 100 → $2.00
    expect(oneLossRefund([u('won', 5), u('void', 4), u('won', 10), u('lost', 2)], 100, false, RULES)).toMatchObject({ refundCents: 200, totalOddsMilli: 100_000 });
    // without the void 4.00 the total is only 20.00
    expect(oneLossRefund([u('won', 5), u('void', 4), u('lost', 4)], 100, false, RULES)).toEqual({ eligible: false, reason: 'odds_too_low' });
  });

  it('free bets, small stakes and the switch', () => {
    const legs = [u('won', 50), u('lost', 2)];
    expect(oneLossRefund(legs, 100, true, RULES)).toEqual({ eligible: false, reason: 'free_bet' });
    expect(oneLossRefund(legs, 99, false, RULES)).toEqual({ eligible: false, reason: 'stake_too_low' });
    expect(oneLossRefund(legs, 50, false, { ...RULES, minStakeCents: 0 })).toMatchObject({ eligible: true });
    expect(oneLossRefund(legs, 100, false, { ...RULES, enabled: false })).toEqual({ eligible: false, reason: 'disabled' });
  });

  it('the maximum refund caps big tickets', () => {
    // 10 000 ÷ 25 ÷ 2 = $200
    const legs = [u('won', 100), u('won', 50), u('lost', 2)];
    expect(oneLossRefund(legs, 100, false, RULES)).toMatchObject({ refundCents: 20_000 });
    expect(oneLossRefund(legs, 100, false, { ...RULES, maxRefundCents: 5000 })).toMatchObject({ refundCents: 5000 });
  });

  it('the divisor and threshold can be changed', () => {
    // 100 ÷ 50 ÷ 2 = $1.00
    expect(oneLossRefund([u('won', 50), u('lost', 2)], 100, false, { ...RULES, divisorMilli: 50_000 })).toMatchObject({ refundCents: 100 });
    expect(oneLossRefund([u('won', 20), u('lost', 2)], 100, false, { ...RULES, minOddsMilli: 50_000 })).toEqual({ eligible: false, reason: 'odds_too_low' });
  });
});

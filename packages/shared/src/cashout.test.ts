import { describe, expect, it } from 'vitest';
import { cashoutOffer } from './cashout';

describe('cashoutOffer', () => {
  it('uses the current odds including margin, then takes off the cash-out deduction', () => {
    // $10 payout pending on one selection now at 2.00 → 50% → $5.00, less 10% → $4.50
    expect(cashoutOffer(1000, [{ state: 'pending', oddsNowMilli: 2000 }], 1000)).toBe(450);
    // Won legs count as certain, void legs are ignored
    expect(cashoutOffer(1000, [{ state: 'won' }, { state: 'void' }, { state: 'pending', oddsNowMilli: 1250 }], 1000)).toBe(720);
    // Two pending: 1/1.5 × 1/2 = 1/3 → 333.33 → less 10% → 300
    expect(cashoutOffer(1000, [{ state: 'pending', oddsNowMilli: 1500 }, { state: 'pending', oddsNowMilli: 2000 }], 1000)).toBe(300);
  });

  it('is always below the fair value and never offered in unsafe cases', () => {
    const fair = 1000 * (1 / 1.8);
    expect(cashoutOffer(1000, [{ state: 'pending', oddsNowMilli: 1800 }], 0)!).toBeLessThanOrEqual(fair);
    expect(cashoutOffer(1000, [{ state: 'lost' }, { state: 'pending', oddsNowMilli: 1100 }], 1000)).toBeNull();
    expect(cashoutOffer(1000, [{ state: 'won' }], 1000)).toBeNull();
    expect(cashoutOffer(1000, [{ state: 'pending', oddsNowMilli: 999 }], 1000)).toBeNull();
    expect(cashoutOffer(0, [{ state: 'pending', oddsNowMilli: 2000 }], 1000)).toBeNull();
    expect(cashoutOffer(1000, [{ state: 'pending', oddsNowMilli: 1000 }], 0)).toBeNull(); // would equal the full payout
  });
});

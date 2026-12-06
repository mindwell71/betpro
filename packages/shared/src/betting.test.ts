import { describe, expect, it } from 'vitest';
import { combinedOddsMilli, evaluateTicket, payoutCents, settleSelection, toOddsMilli } from './betting';

describe('odds and payout maths', () => {
  it('converts odds exactly', () => {
    expect(toOddsMilli(2.3)).toBe(2300);
    expect(toOddsMilli(1.05)).toBe(1050);
  });
  it('pays stake × odds, rounded down to the cent', () => {
    expect(payoutCents(1000, [2300])).toBe(2300); // $10 @ 2.30 → $23.00
    expect(payoutCents(1000, [2300, 3400])).toBe(7820); // accumulator → $78.20
    expect(payoutCents(333, [1333])).toBe(443); // 443.889¢ → 443¢
  });
  it('stays exact for big accumulators', () => {
    const legs = Array.from({ length: 20 }, () => 1500);
    expect(payoutCents(100, legs)).toBe(332525); // 1.5^20 = 3325.256… → $3,325.25
  });
  it('rejects impossible odds', () => expect(() => payoutCents(100, [900])).toThrow(RangeError));
  it('combines odds', () => {
    expect(combinedOddsMilli([2300, 3400])).toBe(7820);
    expect(combinedOddsMilli([])).toBe(1000);
  });
});

describe('settling selections on the 90-minute score', () => {
  it('match result', () => {
    expect(settleSelection('1x2', '1', 2, 1)).toBe('won');
    expect(settleSelection('1x2', 'X', 2, 1)).toBe('lost');
    expect(settleSelection('1x2', 'X', 1, 1)).toBe('won');
    expect(settleSelection('1x2', '2', 0, 3)).toBe('won');
  });
  it('total goals over/under 2.5', () => {
    expect(settleSelection('over_under_2_5', 'Over', 2, 1)).toBe('won');
    expect(settleSelection('over_under_2_5', 'Under', 2, 1)).toBe('lost');
    expect(settleSelection('over_under_2_5', 'Under', 1, 1)).toBe('won');
  });
  it('both teams to score', () => {
    expect(settleSelection('btts', 'Yes', 1, 1)).toBe('won');
    expect(settleSelection('btts', 'Yes', 2, 0)).toBe('lost');
    expect(settleSelection('btts', 'No', 0, 0)).toBe('won');
  });
  it('never guesses unknown markets or labels: void', () => {
    expect(settleSelection('corners', 'Over', 1, 1)).toBe('void');
    expect(settleSelection('1x2', 'Home', 1, 0)).toBe('void');
  });
});

describe('evaluating tickets', () => {
  it('stays open while any leg is pending', () => {
    expect(evaluateTicket(1000, [{ result: 'won', oddsMilli: 2000 }, { result: 'pending', oddsMilli: 2000 }])).toEqual({ status: 'open' });
  });
  it('is lost as soon as one leg loses, even with pending legs', () => {
    expect(evaluateTicket(1000, [{ result: 'lost', oddsMilli: 2000 }, { result: 'pending', oddsMilli: 2000 }])).toEqual({ status: 'lost', payoutCents: 0 });
  });
  it('pays the winning legs; void legs count as 1.00', () => {
    expect(evaluateTicket(1000, [{ result: 'won', oddsMilli: 2000 }, { result: 'void', oddsMilli: 3000 }])).toEqual({ status: 'won', payoutCents: 2000 });
  });
  it('refunds the stake when every leg is void', () => {
    expect(evaluateTicket(1000, [{ result: 'void', oddsMilli: 2000 }])).toEqual({ status: 'void', payoutCents: 1000 });
  });
});

import { potentialPayout, splitWinnings } from './betting';

describe('winnings: the customer gets the full stake × odds', () => {
  it('pays everything, nothing is kept by BetProStar', () => {
    // $10 @ 2.30 → $23 paid
    expect(splitWinnings(1000, 2300)).toEqual({ grossCents: 2300, netWinningsCents: 1300, payoutCents: 2300 });
    expect(splitWinnings(1000, 1000)).toMatchObject({ netWinningsCents: 0, payoutCents: 1000 });
  });
  it('multiples: stake × all odds', () => {
    // $5 @ 2.00 × 1.80 = $18
    expect(potentialPayout(500, [2000, 1800])).toEqual({ grossCents: 1800, netWinningsCents: 1300, payoutCents: 1800 });
  });
});

describe('decidedByScore (live markets that must disappear)', () => {
  it('hides Over/Under 2.5 once 3 goals are in, and both-teams-to-score once both have scored', async () => {
    const { decidedByScore } = await import('./betting');
    expect(decidedByScore('over_under_2_5', 1, 1)).toBe(false);
    expect(decidedByScore('over_under_2_5', 2, 1)).toBe(true);
    expect(decidedByScore('over_under_2_5', 3, 0)).toBe(true);
    expect(decidedByScore('btts', 2, 0)).toBe(false);
    expect(decidedByScore('btts', 1, 1)).toBe(true);
    expect(decidedByScore('1x2', 5, 0)).toBe(false); // only decided at full time
    expect(decidedByScore('btts', null, null)).toBe(false);
  });
});

describe('ticketUnits (COMBINED selections settle as one)', () => {
  it('groups COMBINED picks into one unit at the combined price', async () => {
    const { ticketUnits, evaluateTicket } = await import('./betting');
    const legs = [
      { result: 'won' as const, oddsMilli: 2000 },
      { result: 'won' as const, oddsMilli: 1500, comboGroup: 1, comboOddsMilli: 2400 },
      { result: 'won' as const, oddsMilli: 1700, comboGroup: 1, comboOddsMilli: 2400 },
    ];
    expect(ticketUnits(legs)).toEqual([{ result: 'won', oddsMilli: 2000 }, { result: 'won', oddsMilli: 2400 }]);
    expect(evaluateTicket(1000, ticketUnits(legs))).toEqual({ status: 'won', payoutCents: 4800 }); // 10 × 2.00 × 2.40
    expect(ticketUnits([{ result: 'won', oddsMilli: 1500, comboGroup: 1, comboOddsMilli: 2400 }, { result: 'lost', oddsMilli: 1700, comboGroup: 1, comboOddsMilli: 2400 }])[0]!.result).toBe('lost');
    expect(ticketUnits([{ result: 'won', oddsMilli: 1500, comboGroup: 1, comboOddsMilli: 2400 }, { result: 'pending', oddsMilli: 1700, comboGroup: 1, comboOddsMilli: 2400 }])[0]!.result).toBe('pending');
    expect(ticketUnits([{ result: 'void', oddsMilli: 1500, comboGroup: 1, comboOddsMilli: 2400 }, { result: 'won', oddsMilli: 1700, comboGroup: 1, comboOddsMilli: 2400 }])[0]!.result).toBe('void');
  });
});

describe('half results in a ticket', () => {
  it('half won pays (1 + odds) / 2 on that selection, half lost pays half, void drops out', () => {
    // Single: $10 at 1.90 half won → 10 × 1.45 = 14.50; half lost → 5.00
    expect(evaluateTicket(1000, [{ result: 'half_won', oddsMilli: 1900 }])).toEqual({ status: 'won', payoutCents: 1450 });
    expect(evaluateTicket(1000, [{ result: 'half_lost', oddsMilli: 1900 }])).toEqual({ status: 'won', payoutCents: 500 });
    // Accumulator: 2.00 won × 1.90 half won × void → 10 × 2 × 1.45 = 29.00
    expect(evaluateTicket(1000, [{ result: 'won', oddsMilli: 2000 }, { result: 'half_won', oddsMilli: 1900 }, { result: 'void', oddsMilli: 3000 }])).toEqual({ status: 'won', payoutCents: 2900 });
    // Any full loss still loses the ticket.
    expect(evaluateTicket(1000, [{ result: 'half_won', oddsMilli: 1900 }, { result: 'lost', oddsMilli: 2000 }])).toEqual({ status: 'lost', payoutCents: 0 });
  });
});

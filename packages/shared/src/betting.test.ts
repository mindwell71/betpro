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

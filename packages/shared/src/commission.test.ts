import { describe, expect, it } from 'vitest';
import { cappedCommission, describePlan, firstDepositCommission, formatUsd, STANDARD_PLAN, ticketCommission } from './commission';

describe('first-deposit commission: 25%, max $3', () => {
  it('pays 25% below the cap', () => {
    expect(firstDepositCommission(1000)).toBe(250); // $10 deposit → $2.50
    expect(firstDepositCommission(400)).toBe(100); // $4 → $1
  });
  it('is capped at $3', () => {
    expect(firstDepositCommission(1200)).toBe(300); // $12 → exactly $3
    expect(firstDepositCommission(100_000)).toBe(300); // $1,000 → still $3
  });
  it('rounds down to the cent', () => expect(firstDepositCommission(333)).toBe(83)); // 83.25¢ → 83¢
});

describe('ticket commission: 30% of stake, max $3 per ticket', () => {
  it('pays 30% of the stake below the cap', () => {
    expect(ticketCommission(500)).toBe(150); // $5 stake → $1.50
    expect(ticketCommission(100)).toBe(30); // $1 → 30¢
  });
  it('is capped at $3 per ticket', () => {
    expect(ticketCommission(1000)).toBe(300); // $10 → exactly $3
    expect(ticketCommission(5000)).toBe(300); // $50 → $3
  });
  it('rounds down', () => expect(ticketCommission(1)).toBe(0)); // 0.3¢ → 0
});

describe('guards', () => {
  it('pays nothing on zero, negative or invalid amounts', () => {
    expect(cappedCommission(0, 2500, 300)).toBe(0);
    expect(cappedCommission(-500, 2500, 300)).toBe(0);
    expect(cappedCommission(10.5, 2500, 300)).toBe(0);
    expect(cappedCommission(1000, 0, 300)).toBe(0);
  });
});

describe('display', () => {
  it('formats dollars', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(123456)).toBe('$1,234.56');
  });
  it('describes the plan to agents without the maximums', () => {
    expect(describePlan(STANDARD_PLAN)).toEqual({
      firstDeposit: '25% of each customer’s first deposit',
      tickets: '30% of the stake on every ticket',
    });
  });
  it('shows the maximums to staff when asked', () => {
    expect(describePlan(STANDARD_PLAN, { showCaps: true })).toEqual({
      firstDeposit: '25% of each customer’s first deposit (max $3.00)',
      tickets: '30% of the stake on every ticket (max $3.00 per ticket)',
    });
  });
});

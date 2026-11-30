/**
 * Agent commission maths. All money is in integer US cents; rates are basis points
 * (2500 = 25%). Results are rounded DOWN to the cent and never exceed the cap.
 */
export interface CommissionPlan {
  firstDepositRateBp: number;
  firstDepositCapCents: number;
  ticketStakeRateBp: number;
  ticketCapCents: number;
}

/** The standard plan: 25% of the first deposit (max $3) + 30% of every ticket stake (max $3 per ticket). */
export const STANDARD_PLAN: CommissionPlan = {
  firstDepositRateBp: 2500,
  firstDepositCapCents: 300,
  ticketStakeRateBp: 3000,
  ticketCapCents: 300,
};

export function cappedCommission(baseCents: number, rateBp: number, capCents: number): number {
  if (!Number.isSafeInteger(baseCents) || baseCents <= 0) return 0;
  if (!Number.isInteger(rateBp) || rateBp <= 0 || !Number.isInteger(capCents) || capCents <= 0) return 0;
  return Math.min(Math.floor((baseCents * rateBp) / 10_000), capCents);
}

export const firstDepositCommission = (depositCents: number, plan: CommissionPlan = STANDARD_PLAN) =>
  cappedCommission(depositCents, plan.firstDepositRateBp, plan.firstDepositCapCents);

export const ticketCommission = (stakeCents: number, plan: CommissionPlan = STANDARD_PLAN) =>
  cappedCommission(stakeCents, plan.ticketStakeRateBp, plan.ticketCapCents);

/** 12345 → "$123.45" */
export function formatUsd(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

/**
 * Plain-English description of a plan. Agents see it without the maximums (the caps still
 * apply silently); staff see it with them.
 */
export function describePlan(p: CommissionPlan, opts: { showCaps?: boolean } = {}): { firstDeposit: string; tickets: string } {
  if (!opts.showCaps) {
    return {
      firstDeposit: `${pct(p.firstDepositRateBp)} of each customer’s first deposit`,
      tickets: `${pct(p.ticketStakeRateBp)} of the stake on every ticket`,
    };
  }
  return {
    firstDeposit: `${pct(p.firstDepositRateBp)} of each customer’s first deposit (max ${formatUsd(p.firstDepositCapCents)})`,
    tickets: `${pct(p.ticketStakeRateBp)} of the stake on every ticket (max ${formatUsd(p.ticketCapCents)} per ticket)`,
  };
}

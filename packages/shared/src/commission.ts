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

/* ---------------- commission levels by sign-ups ---------------- */

/**
 * One commission level: agents with at least `minSignups` sign-ups earn these rates.
 * Rates in basis points (2500 = 25%), caps in US cents (0 = no cap).
 */
export interface CommissionLevel extends CommissionPlan {
  minSignups: number;
}

/** Staff settings: when on, every agent's commission follows the level their sign-ups unlock. */
export interface AgentLevels {
  enabled: boolean;
  /** Count only sign-ups who have made a deposit (stops fake sign-ups unlocking levels). */
  depositedOnly: boolean;
  /** Sorted by minSignups; the first level starts at 0. */
  levels: CommissionLevel[];
}

export const DEFAULT_AGENT_LEVELS: AgentLevels = {
  enabled: false,
  depositedOnly: true,
  levels: [
    { minSignups: 0, ...STANDARD_PLAN },
    { minSignups: 20, firstDepositRateBp: 3000, firstDepositCapCents: 400, ticketStakeRateBp: 3500, ticketCapCents: 400 },
    { minSignups: 50, firstDepositRateBp: 4000, firstDepositCapCents: 500, ticketStakeRateBp: 4000, ticketCapCents: 500 },
  ],
};

/** Problems with staff-entered levels, or null. */
export function agentLevelsProblem(levels: CommissionLevel[]): string | null {
  if (levels.length < 1) return 'Add at least one level';
  if (levels.length > 10) return 'At most 10 levels';
  if (levels[0]!.minSignups !== 0) return 'Level 1 must start at 0 sign-ups';
  for (let i = 0; i < levels.length; i++) {
    const l = levels[i]!;
    if (![l.minSignups, l.firstDepositRateBp, l.firstDepositCapCents, l.ticketStakeRateBp, l.ticketCapCents].every((n) => Number.isSafeInteger(n) && n >= 0)) return `Level ${i + 1}: numbers must be 0 or more`;
    if (l.firstDepositRateBp > 10_000 || l.ticketStakeRateBp > 10_000) return `Level ${i + 1}: a percentage can't be over 100%`;
    const next = levels[i + 1];
    if (next && next.minSignups <= l.minSignups) return `Level ${i + 2} must need more sign-ups than level ${i + 1}`;
  }
  return null;
}

/** The level (0-based index) an agent with `signups` sign-ups has unlocked. */
export function agentLevelIndex(levels: CommissionLevel[], signups: number): number {
  let idx = 0;
  levels.forEach((l, i) => {
    if (signups >= l.minSignups) idx = i;
  });
  return idx;
}

/**
 * Till operators and marketing workers: each has their own referral link, monthly targets with pay
 * levels set per job type, and a locked salary account released every Monday.
 */

export const WORKER_POSITIONS = [
  { key: 'till', label: 'Till operator' },
  { key: 'marketing', label: 'Marketing' },
] as const;
export type WorkerPosition = (typeof WORKER_POSITIONS)[number]['key'];
export const isWorkerPosition = (p: string): p is WorkerPosition => WORKER_POSITIONS.some((x) => x.key === p);

export const WORKER_METRICS = [
  { key: 'signups', label: 'Customers who sign up through their link' },
  { key: 'depositing_signups', label: 'Customers who sign up through their link and deposit at least the minimum' },
  { key: 'deposit_volume', label: 'Money deposited by their customers' },
] as const;
export type WorkerMetric = (typeof WORKER_METRICS)[number]['key'];

export interface WorkerTier {
  /** Customers (count metrics) or cents (deposit_volume). */
  target: number;
  rewardCents: number;
}
export interface WorkerTarget {
  id: string;
  metric: WorkerMetric;
  /** depositing_signups: each customer's deposits in the month must reach this. */
  minDepositCents: number;
  tiers: WorkerTier[];
}
export type WorkerPlans = Record<WorkerPosition, WorkerTarget[]>;

/** Ready-made targets until the owner changes them (each target pays its highest level reached). */
export const DEFAULT_WORKER_PLANS: WorkerPlans = {
  till: [
    { id: 'till-customers', metric: 'signups', minDepositCents: 0, tiers: [{ target: 30, rewardCents: 2000 }, { target: 60, rewardCents: 5000 }, { target: 120, rewardCents: 12000 }] },
    { id: 'till-deposits', metric: 'deposit_volume', minDepositCents: 0, tiers: [{ target: 100_000, rewardCents: 2500 }, { target: 300_000, rewardCents: 8000 }, { target: 800_000, rewardCents: 20000 }] },
  ],
  marketing: [
    { id: 'mkt-signups', metric: 'signups', minDepositCents: 0, tiers: [{ target: 100, rewardCents: 3000 }, { target: 250, rewardCents: 8000 }, { target: 500, rewardCents: 18000 }] },
    { id: 'mkt-depositors', metric: 'depositing_signups', minDepositCents: 500, tiers: [{ target: 40, rewardCents: 4000 }, { target: 100, rewardCents: 11000 }, { target: 200, rewardCents: 25000 }] },
    { id: 'mkt-deposits', metric: 'deposit_volume', minDepositCents: 0, tiers: [{ target: 200_000, rewardCents: 3000 }, { target: 600_000, rewardCents: 10000 }, { target: 1_500_000, rewardCents: 25000 }] },
  ],
};

/** Pay for one target: the highest level reached (0 below the first level). */
export function tierReward(tiers: WorkerTier[], value: number): { rewardCents: number; level: number } {
  let best = { rewardCents: 0, level: 0 };
  [...tiers].sort((a, b) => a.target - b.target).forEach((t, i) => {
    if (value >= t.target) best = { rewardCents: t.rewardCents, level: i + 1 };
  });
  return best;
}

/** The next level still to reach, or null when the top one is reached. */
export function nextTier(tiers: WorkerTier[], value: number): WorkerTier | null {
  return [...tiers].sort((a, b) => a.target - b.target).find((t) => value < t.target) ?? null;
}

export const isWorkerMoneyMetric = (m: WorkerMetric) => m === 'deposit_volume';

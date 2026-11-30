/**
 * Daily request budget for API-Football.
 *
 * The plan allows DAILY_LIMIT requests per day; the counter resets at 00:00 UTC (= 02:00 CAT,
 * Harare) and unused requests expire. The shares below add up to the full 75,000 so the whole
 * quota is used. Before calling the API a job asks `allow()`. It may go ahead if either
 *   - it is within its own share for this point of the day (so a busy morning can't eat the
 *     evening's live-betting budget), or
 *   - the whole system is behind schedule, i.e. other jobs left requests unused: spare capacity
 *     is shared rather than left to expire.
 * The day's total can never exceed the daily limit (minus the optional reserve, default 0).
 */

export type BudgetJob = 'live_odds' | 'live_scores' | 'results' | 'odds_near' | 'odds_far' | 'fixtures';

/** How the full 75,000 requests/day are planned (see docs/SPORTS_DATA.md for the reasoning). */
export const DEFAULT_SHARES: Record<BudgetJob, number> = {
  live_odds: 29_000, // /odds/live every 3 s              = 28,800/day
  live_scores: 17_500, // /fixtures?live=all every 5 s      = 17,280/day
  results: 4_000, // /fixtures?ids= every 30 s           ≈ 2,880–4,000/day
  odds_near: 15_000, // today + tomorrow odds every 8 min  ≈ 80 pages × 180 = 14,400/day
  odds_far: 7_500, // days 2–7 odds every 50 min          ≈ 240 pages × 28.8 = 6,912/day
  fixtures: 2_000, // fixtures for 8 days every 10 min     = 8 × 144 = 1,152/day
};
// Total 75,000 = the whole daily quota; nothing is held back (leftovers would expire at 02:00 CAT).

/** Requests each job uses per day at its normal interval (docs/SPORTS_DATA.md). */
export const EXPECTED_DAILY: Record<BudgetJob, number> = {
  live_odds: 28_800,
  live_scores: 17_280,
  results: 3_500,
  odds_near: 14_400,
  odds_far: 6_912,
  fixtures: 1_152,
};

/** Where spare requests go when the day is running under budget. */
const SPARE_SPLIT: Partial<Record<BudgetJob, number>> = { live_odds: 0.6, live_scores: 0.4 };

const DAY_MS = 86_400_000;

export class RequestBudget {
  private used: Record<BudgetJob, number>;
  private dayStart: number;
  /** Remaining requests reported by the API (x-ratelimit-requests-remaining), if known. */
  private apiRemaining: number | null = null;

  constructor(
    private readonly opts: { dailyLimit: number; reserve: number; resetUtcHour: number; shares?: Partial<Record<BudgetJob, number>> },
    private readonly now: () => number = Date.now,
  ) {
    this.dayStart = this.currentDayStart();
    this.used = this.zero();
  }

  private zero(): Record<BudgetJob, number> {
    return { live_odds: 0, live_scores: 0, results: 0, odds_near: 0, odds_far: 0, fixtures: 0 };
  }

  share(job: BudgetJob): number {
    return this.opts.shares?.[job] ?? DEFAULT_SHARES[job];
  }

  /** Start of the current quota day (most recent reset), in ms since epoch. */
  currentDayStart(): number {
    const t = this.now();
    const d = new Date(t);
    let start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), this.opts.resetUtcHour);
    if (start > t) start -= DAY_MS;
    return start;
  }

  nextReset(): Date {
    return new Date(this.currentDayStart() + DAY_MS);
  }

  private rollOver() {
    const start = this.currentDayStart();
    if (start !== this.dayStart) {
      this.dayStart = start;
      this.used = this.zero();
      this.apiRemaining = null;
    }
  }

  /** Fraction of the quota day that has passed (0…1). */
  elapsed(): number {
    return Math.min(1, Math.max(0, (this.now() - this.dayStart) / DAY_MS));
  }

  /** Requests the job may have used by now: its share pro-rata, plus a small burst allowance. */
  allowance(job: BudgetJob): number {
    const share = this.share(job);
    return Math.ceil(share * this.elapsed() + Math.max(20, share * 0.02));
  }

  remainingToday(): number {
    const ours = this.opts.dailyLimit - Object.values(this.used).reduce((a, b) => a + b, 0);
    return this.apiRemaining === null ? ours : Math.min(ours, this.apiRemaining);
  }

  /** Requests the whole system may have used by now (all shares pro-rata + burst). */
  private totalAllowance(): number {
    const limit = this.opts.dailyLimit - this.opts.reserve;
    return Math.ceil(limit * this.elapsed() + Math.max(50, limit * 0.005));
  }

  allow(job: BudgetJob, requests = 1): boolean {
    this.rollOver();
    if (this.remainingToday() - requests < this.opts.reserve) return false;
    if (this.used[job] + requests <= this.allowance(job)) return true;
    // Borrow spare capacity other jobs left unused, as long as the day as a whole stays on pace.
    const usedTotal = Object.values(this.used).reduce((a, b) => a + b, 0);
    return usedTotal + requests <= this.totalAllowance();
  }

  record(job: BudgetJob, requests = 1, apiRemaining?: number | null) {
    this.rollOver();
    this.used[job] += requests;
    if (apiRemaining !== undefined && apiRemaining !== null) this.apiRemaining = apiRemaining;
  }

  /**
   * Interval for a job right now. If the day is heading to finish with requests unused (they
   * expire at the reset), the spare is spent on faster live odds (60%) and live scores (40%).
   * Never faster than once per `minSeconds`; never slower than the normal interval.
   */
  boostedInterval(job: BudgetJob, baseSeconds: number, minSeconds = 1): number {
    const share = SPARE_SPLIT[job];
    if (!share) return baseSeconds;
    this.rollOver();
    const secondsLeft = Math.max(60, (this.dayStart + DAY_MS - this.now()) / 1000);
    const plannedRest = Object.values(EXPECTED_DAILY).reduce((a, b) => a + b, 0) * (1 - this.elapsed());
    const spare = this.remainingToday() - this.opts.reserve - plannedRest;
    if (spare <= 0) return baseSeconds;
    const rate = 1 / baseSeconds + (spare * share) / secondsLeft;
    return Math.max(minSeconds, Math.min(baseSeconds, 1 / rate));
  }

  snapshot() {
    this.rollOver();
    const jobs = (Object.keys(this.used) as BudgetJob[]).map((job) => ({ job, used: this.used[job], share: this.share(job), allowedNow: this.allowance(job) }));
    return {
      dailyLimit: this.opts.dailyLimit,
      usedToday: Object.values(this.used).reduce((a, b) => a + b, 0),
      remainingToday: this.remainingToday(),
      apiRemaining: this.apiRemaining,
      dayStartedAt: new Date(this.dayStart).toISOString(),
      nextResetAt: this.nextReset().toISOString(),
      jobs,
    };
  }
}

/**
 * Daily request budget for API-Football.
 *
 * The plan allows DAILY_LIMIT requests per day (75,000); the counter resets at 00:00 UTC (= 02:00
 * CAT, Harare) and unused requests expire, so the whole 75,000 is planned (no reserve by default).
 * Fetching runs from 02:00 to midnight Zimbabwe time (the first 22 hours of the quota day).
 *
 * Before calling the API a job asks `allow()`. It may go ahead if either
 *   - it is within its own share for this point of the operating day (so a busy morning can't eat
 *     the evening's live-betting budget), or
 *   - the whole system is behind schedule, i.e. other jobs left requests unused: spare capacity
 *     is shared rather than left to expire.
 * The day's total never goes above the daily limit (nor into a reserve, if one is set).
 */

export type BudgetJob = 'live_scores' | 'live_odds' | 'live_details' | 'results' | 'fixtures' | 'odds_near' | 'odds_far' | 'standings' | 'teams' | 'h2h' | 'leagues';

export const BUDGET_JOBS: BudgetJob[] = ['live_scores', 'live_odds', 'live_details', 'results', 'fixtures', 'odds_near', 'odds_far', 'standings', 'teams', 'h2h', 'leagues'];

/**
 * How the 75,000 requests a day are planned. Shares are ceilings for busy days; spare requests one
 * job leaves are used by the others (see allow()), so the day's quota is not wasted.
 */
export const DEFAULT_SHARES: Record<BudgetJob, number> = {
  live_scores: 10_000, // /fixtures?live=all every 8 s (all live matches, 1 request)    ≤ 9,900/day
  live_odds: 16_000, // /odds/live every 5 s (all live matches, 1 request)             ≤ 15,840/day
  live_details: 12_000, // /fixtures?ids= (20 live matches each) every 20 s: events + statistics
  results: 3_500, // /fixtures?ids= (20 each) every 30 s for matches that should have ended
  fixtures: 2_500, // /fixtures?date= for today + 7 days, every 5 min = 8 × 264 = 2,112/day
  odds_near: 15_000, // /odds?date= today + tomorrow (next 48 h first), every 30 min, then matches one by one
  odds_far: 8_000, // /odds?date= days 2–7, every 90 min, then matches one by one
  standings: 4_500, // /standings per league with matches this week, every 30 min
  teams: 1_250, // /teams per league with matches this week, once a day
  h2h: 2_000, // /fixtures/headtohead per match in the next 48 h, once a day each
  leagues: 250, // /leagues (every league and country, 1 request), once a day
};
// Total 75,000: the whole daily quota.

/**
 * Share of a job's daily share it may use at once, ahead of the pro-rata pace. Jobs that fetch in
 * bulk every few hours (odds every 3 h, tables hourly, teams daily) need a whole run's worth at once.
 */
const BURST: Record<BudgetJob, number> = {
  live_scores: 0.02,
  live_odds: 0.02,
  live_details: 0.02,
  results: 0.02,
  fixtures: 0.05,
  odds_near: 0.15,
  odds_far: 0.15,
  standings: 0.06,
  teams: 1,
  h2h: 0.1,
  leagues: 1,
};

const DAY_MS = 86_400_000;

export interface BudgetOptions {
  dailyLimit: number;
  /** Requests never used by scheduled jobs. */
  reserve: number;
  resetUtcHour: number;
  /** Hours of the quota day in which jobs run (22 = 02:00 to midnight CAT). Shares are paced over these hours. */
  operatingHours?: number;
  shares?: Partial<Record<BudgetJob, number>>;
}

export class RequestBudget {
  private used: Record<BudgetJob, number>;
  private failed: Record<BudgetJob, number>;
  private dayStart: number;
  /** Remaining requests reported by the API (x-ratelimit-requests-remaining), if known. */
  private apiRemaining: number | null = null;

  constructor(
    private readonly opts: BudgetOptions,
    private readonly now: () => number = Date.now,
  ) {
    this.dayStart = this.currentDayStart();
    this.used = this.zero();
    this.failed = this.zero();
  }

  private zero(): Record<BudgetJob, number> {
    return Object.fromEntries(BUDGET_JOBS.map((j) => [j, 0])) as Record<BudgetJob, number>;
  }

  get reserve() {
    return this.opts.reserve;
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
      this.failed = this.zero();
      this.apiRemaining = null;
    }
  }

  /** Fraction of the operating day that has passed (0…1). */
  elapsed(): number {
    const hours = this.opts.operatingHours ?? 24;
    return Math.min(1, Math.max(0, (this.now() - this.dayStart) / (hours * 3_600_000)));
  }

  /** Requests the job may have used by now: its share pro-rata, plus one run's worth ahead (BURST). */
  allowance(job: BudgetJob): number {
    const share = this.share(job);
    return Math.min(share, Math.ceil(share * this.elapsed() + Math.max(20, share * BURST[job])));
  }

  usedToday(): number {
    return Object.values(this.used).reduce((a, b) => a + b, 0);
  }

  remainingToday(): number {
    const ours = this.opts.dailyLimit - this.usedToday();
    return this.apiRemaining === null ? ours : Math.min(ours, this.apiRemaining);
  }

  /** Requests the whole system may have used by now (the usable quota pro-rata + burst). */
  private totalAllowance(): number {
    const limit = this.opts.dailyLimit - this.opts.reserve;
    return Math.ceil(limit * this.elapsed() + Math.max(50, limit * 0.005));
  }

  allow(job: BudgetJob, requests = 1): boolean {
    this.rollOver();
    if (this.remainingToday() - requests < this.opts.reserve) return false;
    if (this.used[job] + requests <= this.allowance(job)) return true;
    // Borrow spare capacity other jobs left unused, as long as the day as a whole stays on pace.
    return this.usedToday() + requests <= this.totalAllowance();
  }

  record(job: BudgetJob, requests = 1, apiRemaining?: number | null) {
    this.rollOver();
    this.used[job] += requests;
    if (apiRemaining !== undefined && apiRemaining !== null) this.apiRemaining = apiRemaining;
  }

  recordFailure(job: BudgetJob, requests = 1) {
    this.rollOver();
    this.failed[job] += requests;
  }

  snapshot() {
    this.rollOver();
    const jobs = BUDGET_JOBS.map((job) => ({ job, used: this.used[job], failed: this.failed[job], share: this.share(job), allowedNow: this.allowance(job) }));
    return {
      dailyLimit: this.opts.dailyLimit,
      reserve: this.opts.reserve,
      usedToday: this.usedToday(),
      remainingToday: this.remainingToday(),
      apiRemaining: this.apiRemaining,
      dayStartedAt: new Date(this.dayStart).toISOString(),
      nextResetAt: this.nextReset().toISOString(),
      jobs,
    };
  }
}

/**
 * Fetching runs between these hours, Zimbabwe time (CAT = UTC+2, no daylight saving).
 * "02-24" = from 02:00 until midnight. Outside them no API request is made.
 */
export function parseOperatingHours(v: string): { start: number; end: number } {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(v);
  const start = m ? Number(m[1]) : 0;
  const end = m ? Number(m[2]) : 24;
  if (!m || start > 23 || end > 24 || end <= start) return { start: 0, end: 24 };
  return { start, end };
}

export function withinOperatingHours(hours: { start: number; end: number }, at = new Date()): boolean {
  const cat = (at.getUTCHours() + 2) % 24 + at.getUTCMinutes() / 60;
  return cat >= hours.start && cat < hours.end;
}

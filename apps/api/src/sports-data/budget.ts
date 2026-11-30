/**
 * Daily request budget for API-Football.
 *
 * The plan allows DAILY_LIMIT requests per day and the counter resets at 00:00 UTC
 * (= 02:00 CAT, Harare). Each sync job gets a fixed share of the day. Before calling the API a
 * job asks `allow()`: it is refused if it has already used more than its share *for this point
 * in the day* (so a busy morning can't eat the evening's live-betting budget), or if the whole
 * day's remaining quota is down to the safety reserve.
 */

export type BudgetJob = 'live_odds' | 'live_scores' | 'results' | 'odds_near' | 'odds_far' | 'fixtures';

/** How 75,000 requests/day are planned (see docs/SPORTS_DATA.md for the reasoning). */
export const DEFAULT_SHARES: Record<BudgetJob, number> = {
  live_odds: 18_000, // /odds/live every 5 s            = 17,280/day
  live_scores: 9_000, // /fixtures?live=all every 10 s   =  8,640/day
  results: 2_500, // /fixtures?ids= for finished games ≈ 1,440–2,000/day
  odds_near: 7_000, // today + tomorrow odds every 30 min ≈ 80 pages × 48 = 3,840/day
  odds_far: 3_000, // days 2–7 odds every 3 h            ≈ 240 pages × 8 = 1,920/day
  fixtures: 1_000, // fixtures for 8 days every 30 min   = 8 × 48 = 384/day
};
// Planned total 40,500 → 34,500 (46%) kept free for busy days, manual syncs and future features.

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

  allow(job: BudgetJob, requests = 1): boolean {
    this.rollOver();
    if (this.remainingToday() - requests < this.opts.reserve) return false;
    return this.used[job] + requests <= this.allowance(job);
  }

  record(job: BudgetJob, requests = 1, apiRemaining?: number | null) {
    this.rollOver();
    this.used[job] += requests;
    if (apiRemaining !== undefined && apiRemaining !== null) this.apiRemaining = apiRemaining;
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

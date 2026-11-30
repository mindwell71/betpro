import { describe, expect, it } from 'vitest';
import { DEFAULT_SHARES, RequestBudget } from '../src/sports-data/budget';

const make = (iso: string, reserve = 500) => {
  let t = new Date(iso).getTime();
  const b = new RequestBudget({ dailyLimit: 75_000, reserve, resetUtcHour: 0 }, () => t);
  return { b, advance: (ms: number) => (t += ms), set: (s: string) => (t = new Date(s).getTime()) };
};

describe('daily request budget (resets 00:00 UTC = 02:00 CAT)', () => {
  it('the quota day starts at 02:00 Harare time', () => {
    // 01:30 CAT on 1 Dec = 23:30 UTC on 30 Nov → still the 30 Nov quota day
    const { b } = make('2026-11-30T23:30:00Z');
    expect(b.snapshot().dayStartedAt).toBe('2026-11-30T00:00:00.000Z');
    expect(b.snapshot().nextResetAt).toBe('2026-12-01T00:00:00.000Z'); // 02:00 CAT
  });

  it('plans the full 75,000 a day: nothing held back', () => {
    expect(Object.values(DEFAULT_SHARES).reduce((a, c) => a + c, 0)).toBe(75_000);
  });

  it('a job is held to its share when the rest of the system is busy too', () => {
    const { b } = make('2026-12-01T06:00:00Z', 0); // 25% of the quota day gone
    // live_odds share 29,000 → its own allowance ≈ 7,250 + burst 580 by now
    expect(b.allowance('live_odds')).toBe(7830);
    b.record('live_odds', 7830);
    b.record('live_scores', 4375);
    b.record('odds_near', 3750);
    b.record('odds_far', 1875);
    b.record('results', 1000);
    b.record('fixtures', 500); // everyone exactly on pace
    expect(b.allow('live_odds')).toBe(false);
  });

  it('spare requests other jobs did not use are shared instead of expiring', () => {
    const { b } = make('2026-12-01T06:00:00Z', 0);
    b.record('live_odds', 7830); // live odds at its own limit, but nothing else ran (quiet day)
    expect(b.allow('live_odds')).toBe(true);
  });

  it('live odds every 3 s and live scores every 5 s run all day without refusals', () => {
    const { b, advance } = make('2026-12-01T00:00:00Z', 0);
    let refused = 0;
    for (let s = 0; s < 86_400; s++) {
      if (s % 3 === 0) b.allow('live_odds') ? b.record('live_odds') : refused++;
      if (s % 5 === 0) b.allow('live_scores') ? b.record('live_scores') : refused++;
      advance(1000);
    }
    expect(refused).toBe(0);
  });

  it('never goes over 75,000 in a day', () => {
    const { b } = make('2026-12-01T23:59:00Z', 0);
    b.record('live_odds', 74_999);
    expect(b.allow('odds_near')).toBe(true);
    b.record('odds_near', 1);
    expect(b.allow('live_odds')).toBe(false);
  });

  it('trusts the API’s own counter of remaining requests', () => {
    const { b } = make('2026-12-01T23:00:00Z', 0);
    b.record('fixtures', 1, 0); // API says nothing left today
    expect(b.allow('live_odds')).toBe(false);
  });

  it('speeds up live polling when requests would otherwise expire unused', () => {
    // Quiet day: at 14:00 CAT (half the quota day) only 20,000 used → ~19,000 spare by the reset.
    const { b } = make('2026-12-01T12:00:00Z', 0);
    b.record('live_odds', 20_000);
    const faster = b.boostedInterval('live_odds', 3);
    expect(faster).toBeLessThan(3);
    expect(faster).toBeGreaterThanOrEqual(1);
    expect(b.boostedInterval('live_scores', 5)).toBeLessThan(5);
    expect(b.boostedInterval('odds_near', 480)).toBe(480); // spare goes to live betting only
  });

  it('keeps the normal speed when the day is on (or over) budget', () => {
    const { b } = make('2026-12-01T12:00:00Z', 0);
    b.record('live_odds', 40_000); // half the day gone, more than half the quota used
    expect(b.boostedInterval('live_odds', 3)).toBe(3);
  });

  it('a whole quiet day still ends up using (almost) all 75,000', () => {
    // Simulate a day where only the live jobs run (no pre-match pages at all) with boosting.
    let t = new Date('2026-12-01T00:00:00Z').getTime();
    const b = new RequestBudget({ dailyLimit: 75_000, reserve: 0, resetUtcHour: 0 }, () => t);
    let nextOdds = 0;
    let nextScores = 0;
    let used = 0;
    for (let s = 0; s < 86_400; s++, t += 1000) {
      used = b.snapshot().usedToday; // read before the clock passes the 02:00 CAT reset
      if (s >= nextOdds) {
        if (b.allow('live_odds')) b.record('live_odds');
        nextOdds = s + b.boostedInterval('live_odds', 3);
      }
      if (s >= nextScores) {
        if (b.allow('live_scores')) b.record('live_scores');
        nextScores = s + b.boostedInterval('live_scores', 5);
      }
    }
    expect(used).toBeLessThanOrEqual(75_000);
    expect(used).toBeGreaterThan(70_000); // vs 46,080 without boosting
  });

  it('starts fresh after the 02:00 CAT reset', () => {
    const { b, set } = make('2026-12-01T23:59:00Z');
    b.record('live_odds', 18_000, 100);
    expect(b.allow('live_odds')).toBe(false);
    set('2026-12-02T00:00:30Z'); // 02:00:30 CAT
    expect(b.snapshot().usedToday).toBe(0);
    expect(b.allow('live_odds')).toBe(true);
  });
});

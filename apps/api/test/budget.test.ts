import { describe, expect, it } from 'vitest';
import { DEFAULT_SHARES, parseOperatingHours, RequestBudget, withinOperatingHours } from '../src/sports-data/budget';

const RESERVE = 0; // nothing held back: the whole 75,000 is used
const make = (iso: string, reserve = RESERVE, operatingHours = 22) => {
  let t = new Date(iso).getTime();
  const b = new RequestBudget({ dailyLimit: 75_000, reserve, resetUtcHour: 0, operatingHours }, () => t);
  return { b, advance: (ms: number) => (t += ms), set: (s: string) => (t = new Date(s).getTime()) };
};

describe('daily request budget (resets 00:00 UTC = 02:00 CAT)', () => {
  it('the quota day starts at 02:00 Harare time', () => {
    // 01:30 CAT on 1 Dec = 23:30 UTC on 30 Nov → still the 30 Nov quota day
    const { b } = make('2026-11-30T23:30:00Z');
    expect(b.snapshot().dayStartedAt).toBe('2026-11-30T00:00:00.000Z');
    expect(b.snapshot().nextResetAt).toBe('2026-12-01T00:00:00.000Z'); // 02:00 CAT
  });

  it('plans all 75,000 requests a day: nothing is held back', () => {
    expect(Object.values(DEFAULT_SHARES).reduce((a, c) => a + c, 0)).toBe(75_000);
  });

  it('uses the whole quota but never goes past it, whatever the jobs ask for', () => {
    const { b } = make('2026-12-01T21:00:00Z');
    b.record('standings', 75_000 - RESERVE - 1);
    expect(b.allow('live_odds')).toBe(true); // the day's last request
    b.record('live_odds', 1);
    expect(b.allow('live_odds')).toBe(false);
    expect(b.snapshot().remainingToday).toBe(RESERVE);
  });

  it('a job is held to its share when the rest of the system is busy too', () => {
    const { b } = make('2026-12-01T05:30:00Z'); // 25% of the 22-hour fetching day gone
    // live_details share 12,000 → its own allowance = 3,000 + burst 240 by now
    expect(b.allowance('live_details')).toBe(3240);
    // The whole system has used its pro-rata 25% of 75,000 (+ a small burst): 19,125.
    b.record('live_details', 3240);
    b.record('standings', 19_125 - 3240);
    expect(b.allow('live_details')).toBe(false);
  });

  it('spare requests other jobs did not use are shared instead of expiring', () => {
    const { b } = make('2026-12-01T05:30:00Z');
    b.record('live_details', 3240); // at its own limit, but nothing else ran (quiet day)
    expect(b.allow('live_details')).toBe(true);
  });

  it('the planned frequencies run all day within their shares, without refusals', () => {
    const { b, advance } = make('2026-12-01T00:00:00Z');
    let refused = 0;
    const ask = (job: Parameters<typeof b.allow>[0], n = 1) => {
      for (let i = 0; i < n; i++) b.allow(job) ? b.record(job) : refused++;
    };
    for (let s = 0; s < 22 * 3600; s++) {
      // Matches live all day long (the busiest case): scores every 8 s, odds every 5 s.
      if (s % 8 === 0) ask('live_scores');
      if (s % 5 === 0) ask('live_odds');
      if (s % 20 === 0) ask('live_details', 3); // 60 live matches, 20 per request, every 20 s
      if (s % 30 === 0) ask('results');
      if (s % 300 === 0) ask('fixtures', 8); // today + 7 days, every 5 min
      if (s % 1800 === 0) ask('odds_near', 200 + 130); // pages, then the matches still without odds
      if (s % 5400 === 0) ask('odds_far', 400 + 100);
      if (s % 1800 === 0) ask('standings', 100);
      if (s === 3600) ask('teams', 400);
      if (s === 5) ask('leagues');
      advance(1000);
    }
    expect(refused).toBe(0);
    expect(b.snapshot().usedToday).toBeLessThan(75_000 - RESERVE);
  });

  it('never goes over the daily limit', () => {
    const { b } = make('2026-12-01T23:59:00Z', 0);
    b.record('live_odds', 74_999);
    expect(b.allow('odds_near')).toBe(true);
    b.record('odds_near', 1);
    expect(b.allow('live_odds')).toBe(false);
  });

  it('trusts the API’s own counter of remaining requests', () => {
    const { b } = make('2026-12-01T20:00:00Z');
    b.record('fixtures', 1, RESERVE); // API says nothing is left today
    expect(b.allow('live_odds')).toBe(false);
  });

  it('counts failed requests for the dashboard', () => {
    const { b } = make('2026-12-01T10:00:00Z');
    b.recordFailure('odds_near');
    b.record('odds_near');
    expect(b.snapshot().jobs.find((j) => j.job === 'odds_near')).toMatchObject({ used: 1, failed: 1 });
  });

  it('starts fresh after the 02:00 CAT reset', () => {
    const { b, set } = make('2026-12-01T21:59:00Z');
    b.record('live_odds', 63_000, RESERVE);
    expect(b.allow('live_odds')).toBe(false);
    set('2026-12-02T00:00:30Z'); // 02:00:30 CAT
    expect(b.snapshot().usedToday).toBe(0);
    expect(b.allow('live_odds')).toBe(true);
  });
});

describe('fetching hours (Zimbabwe time)', () => {
  const hours = parseOperatingHours('02-24');
  it('fetches from 02:00 until midnight, and pauses from midnight to 02:00', () => {
    expect(withinOperatingHours(hours, new Date('2026-12-01T00:00:00Z'))).toBe(true); // 02:00 CAT
    expect(withinOperatingHours(hours, new Date('2026-12-01T21:59:00Z'))).toBe(true); // 23:59 CAT
    expect(withinOperatingHours(hours, new Date('2026-12-01T22:00:00Z'))).toBe(false); // midnight CAT
    expect(withinOperatingHours(hours, new Date('2026-12-01T23:59:00Z'))).toBe(false); // 01:59 CAT
  });
  it('falls back to all day for a setting it cannot read', () => {
    expect(parseOperatingHours('nonsense')).toEqual({ start: 0, end: 24 });
    expect(parseOperatingHours('6-6')).toEqual({ start: 0, end: 24 });
  });
});

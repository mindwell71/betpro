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

  it('plans well under 75,000 a day, leaving a large reserve', () => {
    const planned = Object.values(DEFAULT_SHARES).reduce((a, c) => a + c, 0);
    expect(planned).toBe(40_500);
    expect(75_000 - planned).toBeGreaterThan(30_000);
  });

  it('a job can only use its share pro-rata through the day', () => {
    const { b } = make('2026-12-01T06:00:00Z'); // 25% of the quota day gone
    // live_odds share 18,000 → allowed ≈ 4,500 + burst 360 by now
    expect(b.allowance('live_odds')).toBe(4860);
    b.record('live_odds', 4860);
    expect(b.allow('live_odds')).toBe(false);
    expect(b.allow('live_scores')).toBe(true); // other jobs keep their own share
  });

  it('live odds polled every 5 s fit exactly in their share all day', () => {
    const { b, advance } = make('2026-12-01T00:00:00Z');
    let refused = 0;
    for (let i = 0; i < 17_280; i++) {
      if (b.allow('live_odds')) b.record('live_odds');
      else refused++;
      advance(5000);
    }
    expect(refused).toBe(0);
  });

  it('stops everything at the safety reserve, using the API’s own counter', () => {
    const { b } = make('2026-12-01T23:00:00Z');
    b.record('fixtures', 1, 400); // API says only 400 left
    expect(b.allow('live_odds')).toBe(false);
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

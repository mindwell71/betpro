import { describe, expect, it } from 'vitest';
import { agentReleaseTimes, currentPeriodKey, PeriodError, resolvePeriod, zonedMidnight } from './periods';

const TZ = 'Africa/Harare'; // UTC+2, no DST
// 30 Nov 2026, 23:30 in Harare = 21:30 UTC
const now = new Date('2026-11-30T21:30:00Z');

describe('resolvePeriod (Africa/Harare)', () => {
  it('today runs from local midnight to the next midnight', () => {
    const p = resolvePeriod({ preset: 'today' }, TZ, now);
    expect(p.from!.toISOString()).toBe('2026-11-29T22:00:00.000Z');
    expect(p.to!.toISOString()).toBe('2026-11-30T22:00:00.000Z');
    expect(p.fromDate).toBe('2026-11-30');
  });
  it('uses the local date, not UTC, near midnight', () => {
    // 00:30 on 1 Dec in Harare is still 30 Nov in UTC
    const p = resolvePeriod({ preset: 'today' }, TZ, new Date('2026-11-30T22:30:00Z'));
    expect(p.fromDate).toBe('2026-12-01');
  });
  it('yesterday, this month, this year', () => {
    expect(resolvePeriod({ preset: 'yesterday' }, TZ, now).fromDate).toBe('2026-11-29');
    const month = resolvePeriod({ preset: 'this_month' }, TZ, now);
    expect([month.fromDate, month.toDate]).toEqual(['2026-11-01', '2026-11-30']);
    expect(month.from!.toISOString()).toBe('2026-10-31T22:00:00.000Z');
    const year = resolvePeriod({ preset: 'this_year' }, TZ, now);
    expect(year.from!.toISOString()).toBe('2025-12-31T22:00:00.000Z');
  });
  it('yesterday on the 1st of January is in the previous year', () => {
    expect(resolvePeriod({ preset: 'yesterday' }, TZ, new Date('2027-01-01T10:00:00Z')).fromDate).toBe('2026-12-31');
  });
  it('all time has no bounds', () => {
    expect(resolvePeriod({ preset: 'all_time' }, TZ, now)).toMatchObject({ from: null, to: null });
  });
  it('custom ranges include the end date', () => {
    const p = resolvePeriod({ preset: 'custom', from: '2026-11-01', to: '2026-11-15' }, TZ, now);
    expect(p.from!.toISOString()).toBe('2026-10-31T22:00:00.000Z');
    expect(p.to!.toISOString()).toBe('2026-11-15T22:00:00.000Z');
  });
  it('rejects bad custom ranges', () => {
    expect(() => resolvePeriod({ preset: 'custom', from: '2026-11-10', to: '2026-11-01' }, TZ, now)).toThrow(PeriodError);
    expect(() => resolvePeriod({ preset: 'custom', from: '2026-02-30', to: '2026-03-01' }, TZ, now)).toThrow(PeriodError);
    expect(() => resolvePeriod({ preset: 'custom' }, TZ, now)).toThrow(PeriodError);
  });
});

describe('zonedMidnight handles daylight saving time', () => {
  it('London in summer is UTC+1', () => expect(zonedMidnight(2026, 7, 1, 'Europe/London').toISOString()).toBe('2026-06-30T23:00:00.000Z'));
  it('London in winter is UTC+0', () => expect(zonedMidnight(2026, 1, 15, 'Europe/London').toISOString()).toBe('2026-01-15T00:00:00.000Z'));
});

import { lastCompletedDay, lastCompletedFriday, lastCompletedWeek } from './periods';

describe('completed periods (Africa/Harare)', () => {
  // Tuesday 1 Dec 2026, 10:00 CAT
  const now = new Date('2026-12-01T08:00:00Z');
  it('yesterday', () => expect(lastCompletedDay('Africa/Harare', now)).toMatchObject({ key: '2026-11-30', from: new Date('2026-11-29T22:00:00Z') }));
  it('last full Monday–Sunday week', () => {
    const w = lastCompletedWeek('Africa/Harare', now);
    expect(w.key).toBe('2026-11-23');
    expect(w.to.toISOString()).toBe('2026-11-29T22:00:00.000Z'); // Monday 30 Nov 00:00 CAT
  });
  it('last finished Friday', () => {
    expect(lastCompletedFriday('Africa/Harare', now).key).toBe('2026-11-27');
    // On a Friday, the previous Friday (today isn't over yet)
    expect(lastCompletedFriday('Africa/Harare', new Date('2026-12-04T12:00:00Z')).key).toBe('2026-11-27');
    // Just after midnight Saturday CAT, Friday is complete
    expect(lastCompletedFriday('Africa/Harare', new Date('2026-12-04T22:30:00Z')).key).toBe('2026-12-04');
  });
});

describe('currentPeriodKey', () => {
  it('gives the local day and the Monday of the local week', () => {
    // Wednesday 9 Dec 2026, 23:30 UTC = Thursday 01:30 in Harare.
    const at = new Date('2026-12-09T23:30:00Z');
    expect(currentPeriodKey('Africa/Harare', 'day', at)).toBe('2026-12-10');
    expect(currentPeriodKey('Africa/Harare', 'week', at)).toBe('2026-12-07');
    expect(currentPeriodKey('UTC', 'day', at)).toBe('2026-12-09');
  });
});

describe('agentReleaseTimes (Wednesday 12:00)', () => {
  const H = 'Africa/Harare'; // UTC+2
  it('before Wednesday noon: last release was the previous Wednesday', () => {
    // Wed 9 Dec 2026, 11:59 Harare = 09:59 UTC
    const r = agentReleaseTimes(H, new Date('2026-12-09T09:59:00Z'));
    expect(r.last.toISOString()).toBe('2026-12-02T10:00:00.000Z');
    expect(r.next.toISOString()).toBe('2026-12-09T10:00:00.000Z');
  });
  it('at and after Wednesday noon: released now, next one in a week', () => {
    expect(agentReleaseTimes(H, new Date('2026-12-09T10:00:00Z')).last.toISOString()).toBe('2026-12-09T10:00:00.000Z');
    const r = agentReleaseTimes(H, new Date('2026-12-12T18:00:00Z')); // Saturday
    expect(r.last.toISOString()).toBe('2026-12-09T10:00:00.000Z');
    expect(r.next.toISOString()).toBe('2026-12-16T10:00:00.000Z');
  });
});

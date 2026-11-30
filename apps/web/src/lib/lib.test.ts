import { describe, expect, it } from 'vitest';
import { parseHomeTab, teamHue, teamInitials } from './sports';
import { formatKickoff } from './time';

describe('teamInitials', () => {
  it('uses the first letters of the first two words', () => expect(teamInitials('Real Sociedad')).toBe('RS'));
  it('uses two letters for one-word names', () => expect(teamInitials('Coventry')).toBe('CO'));
  it('ignores punctuation', () => expect(teamInitials('A.F.C. Bournemouth')).toBe('AF'));
  it('handles empty names', () => expect(teamInitials('  ')).toBe('?'));
});

describe('teamHue', () => {
  it('is stable and in range', () => {
    expect(teamHue('Ipswich')).toBe(teamHue('Ipswich'));
    expect(teamHue('Ipswich')).toBeGreaterThanOrEqual(0);
    expect(teamHue('Ipswich')).toBeLessThan(360);
  });
});

describe('parseHomeTab', () => {
  it('accepts known tabs', () => expect(parseHomeTab('live')).toBe('live'));
  it('falls back to upcoming', () => {
    expect(parseHomeTab('nope')).toBe('upcoming');
    expect(parseHomeTab(undefined)).toBe('upcoming');
  });
});

describe('formatKickoff', () => {
  const now = new Date('2026-11-30T10:00:00Z');
  it('labels today', () => expect(formatKickoff('2026-11-30T18:00:00Z', now, 'UTC')).toBe('Today · 18:00'));
  it('labels tomorrow', () => expect(formatKickoff('2026-12-01T20:00:00Z', now, 'UTC')).toBe('Tomorrow · 20:00'));
  it('shows the date further out', () => expect(formatKickoff('2026-12-05T15:30:00Z', now, 'UTC')).toBe('Sat 5 Dec · 15:30'));
  it('respects the time zone', () => expect(formatKickoff('2026-11-30T23:30:00Z', now, 'Africa/Nairobi')).toBe('Tomorrow · 02:30'));
});

import { describe, expect, it } from 'vitest';
import { accumulatorOdds, formatOdds, potentialReturn } from './odds';
import { matchListQuerySchema } from './schemas';

describe('accumulatorOdds', () => {
  it('returns 0 for an empty slip', () => expect(accumulatorOdds([])).toBe(0));
  it('returns the single price for one leg', () => expect(accumulatorOdds([2.3])).toBe(2.3));
  it('multiplies legs and rounds to 2 dp', () => expect(accumulatorOdds([2.3, 3.4, 2.9])).toBe(22.68));
  it('rejects odds below 1', () => expect(() => accumulatorOdds([0.5])).toThrow(RangeError));
});

describe('potentialReturn', () => {
  it('multiplies stake by odds', () => expect(potentialReturn(10, 2.3)).toBe(23));
  it('rounds down, never up', () => expect(potentialReturn(3.33, 3.33)).toBe(11.08));
  it('returns 0 for invalid stakes', () => {
    expect(potentialReturn(0, 2)).toBe(0);
    expect(potentialReturn(-5, 2)).toBe(0);
    expect(potentialReturn(Number.NaN, 2)).toBe(0);
  });
});

describe('formatOdds', () => {
  it('always shows two decimals', () => expect(formatOdds(3.4)).toBe('3.40'));
});

describe('matchListQuerySchema', () => {
  it('applies defaults', () => expect(matchListQuerySchema.parse({})).toEqual({ limit: 30, offset: 0 }));
  it('parses booleans and numbers from query strings', () => {
    expect(matchListQuerySchema.parse({ featured: 'true', limit: '5', status: 'live' })).toEqual({
      featured: true,
      limit: 5,
      offset: 0,
      status: 'live',
    });
  });
  it('rejects unsafe sport slugs and huge limits', () => {
    expect(matchListQuerySchema.safeParse({ sport: "x'; drop" }).success).toBe(false);
    expect(matchListQuerySchema.safeParse({ limit: '1000' }).success).toBe(false);
    expect(matchListQuerySchema.safeParse({ offset: '-1' }).success).toBe(false);
  });
});

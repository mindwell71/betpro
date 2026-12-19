import { describe, expect, it } from 'vitest';
import { marketInfo } from './market-info';

describe('market explanations', () => {
  it('explains the main markets', () => {
    expect(marketInfo('1x2')).toContain('1 = home team wins, X = draw, 2 = away team wins');
    expect(marketInfo('btts')).toContain('both teams score');
    expect(marketInfo('dnb')).toContain('stake is returned');
  });
  it('explains each goal line with its numbers', () => {
    expect(marketInfo('over_under_2_5')).toContain('Over 2.5 wins with 3 or more goals; Under 2.5 wins with 2 or fewer');
    expect(marketInfo('over_under_1h_0_5')).toContain('first half');
    expect(marketInfo('home_total_1_5')).toContain('home team');
    expect(marketInfo('over_under')).toContain('over or under the line shown'); // the grouped table
  });
  it('explains feed markets by their name, and always says something', () => {
    expect(marketInfo('af_45', 'Corners Over Under')).toContain('corner');
    expect(marketInfo('af_92', 'Anytime Goal Scorer')).toContain('at least one goal');
    expect(marketInfo('af_80', 'Cards Over/Under')).toContain('cards');
    expect(marketInfo('af_999', 'Something new')).toContain('Pick one of the options');
  });
});

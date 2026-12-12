import { describe, expect, it } from 'vitest';
import { lateGroupOf, marketDecided, selectionDecided, type LivePhase } from './live-markets';
import { liveCutoffFor, liveLock } from './live';

const at = (home: number, away: number, status = '2H', ht: [number, number] | null = [home, away]): LivePhase => ({ home, away, providerStatus: status, elapsedMinutes: status === '1H' ? 30 : 60, halftimeHome: ht?.[0] ?? null, halftimeAway: ht?.[1] ?? null });

describe('live: options the score has already decided', () => {
  it('total goals: both options of a passed line are decided, a line still open is not', () => {
    expect(marketDecided('over_under_1_5', ['Over', 'Under'], at(1, 1))).toBe(true);
    expect(selectionDecided('over_under_2_5', 'Over', at(1, 1))).toBe(false);
    expect(selectionDecided('over_under_2_5', 'Under', at(1, 1))).toBe(false);
  });

  it('correct score: scores already passed disappear, reachable ones stay', () => {
    expect(selectionDecided('correct_score', '0:0', at(1, 0))).toBe(true);
    expect(selectionDecided('correct_score', '0:1', at(1, 0))).toBe(true);
    expect(selectionDecided('correct_score', '1:0', at(1, 0))).toBe(false);
    expect(selectionDecided('correct_score', '2:1', at(1, 0))).toBe(false);
  });

  it('both teams to score, team totals, clean sheet, exact goals', () => {
    expect(marketDecided('btts', ['Yes', 'No'], at(1, 1))).toBe(true);
    expect(marketDecided('btts', ['Yes', 'No'], at(1, 0))).toBe(false);
    expect(marketDecided('home_total_0_5', ['Over', 'Under'], at(1, 0))).toBe(true);
    expect(marketDecided('away_clean_sheet', ['Yes', 'No'], at(1, 0))).toBe(true);
    expect(selectionDecided('exact_goals', '1', at(1, 1))).toBe(true);
    expect(selectionDecided('exact_goals', '3', at(1, 1))).toBe(false);
  });

  it('the match result is never decided while goals can still come', () => {
    expect(marketDecided('1x2', ['1', 'X', '2'], at(4, 0))).toBe(false);
    expect(marketDecided('double_chance', ['1X', '12', 'X2'], at(0, 0))).toBe(false);
  });

  it('first-half markets close at half time; second-half ones are judged from the half-time score', () => {
    expect(selectionDecided('1h_1x2', '1', at(0, 0, '1H', null))).toBe(false);
    expect(selectionDecided('1h_1x2', '1', at(0, 0, 'HT'))).toBe(true);
    expect(selectionDecided('1h_btts', 'No', at(1, 1, '1H', null))).toBe(true); // both scored already
    expect(selectionDecided('2h_btts', 'Yes', at(1, 0, '1H', null))).toBe(false); // half-time score unknown
  });

  it('staff markets and unknown scores are never treated as decided', () => {
    expect(selectionDecided('af_l12', 'Yes', at(3, 3))).toBe(false);
    expect(selectionDecided('over_under_1_5', 'Over', { home: null, away: null, providerStatus: '1H' })).toBe(false);
  });
});

describe('live: markets admin keeps open after the cutoff', () => {
  const rules = { liveBettingEnabled: true, liveOddsMaxAgeSeconds: 60, liveGoalLockSeconds: 0, liveCutoffMinute: 75, liveLateMarkets: ['goals', 'btts'], liveLateCutoffMinute: 88 };
  const ev = (min: number) => ({ status: 'live', providerStatus: '2H', elapsedMinutes: min, liveOddsUpdatedAt: new Date(), scoreChangedAt: null });

  it('groups markets', () => {
    expect(lateGroupOf('over_under_2_5')).toBe('goals');
    expect(lateGroupOf('home_total_1_5')).toBe('goals');
    expect(lateGroupOf('1x2')).toBe('result');
    expect(lateGroupOf('ah_m1_5')).toBe('handicap');
    expect(lateGroupOf('af_l55')).toBe('other_live');
    expect(lateGroupOf('1h_1x2')).toBe(null);
  });

  it('chosen kinds stay open until the later minute; the rest close at the usual one', () => {
    expect(liveCutoffFor(rules, 'over_under_2_5')).toBe(88);
    expect(liveCutoffFor(rules, '1x2')).toBe(75);
    expect(liveLock(ev(80), rules, new Date(), 'over_under_2_5')).toBe(null);
    expect(liveLock(ev(80), rules, new Date(), '1x2')?.code).toBe('closed_late');
    expect(liveLock(ev(80), rules)?.code).toBe('closed_late'); // whole match: usual minute
    expect(liveLock(ev(88), rules, new Date(), 'btts')?.code).toBe('closed_late');
  });
});

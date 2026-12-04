import { describe, expect, it } from 'vitest';
import { ahKey, ahLine, isLiveStaffMarket, isStaffMarket, marketGroup, marketSortKey, needsHalfTime, settleMarket, staffMarketKey } from './markets';

const s = (home: number, away: number) => ({ home, away });
const ft21 = s(2, 1);
const ht10 = s(1, 0);

describe('settling every market', () => {
  it('full-time result markets', () => {
    expect(settleMarket('1x2', '1', ft21, null)).toBe('won');
    expect(settleMarket('double_chance', 'X2', ft21, null)).toBe('lost');
    expect(settleMarket('dnb', '1', ft21, null)).toBe('won');
    expect(settleMarket('dnb', '2', s(1, 1), null)).toBe('void'); // draw: stake back
    expect(settleMarket('btts', 'Yes', ft21, null)).toBe('won');
  });

  it('goal lines, team totals, odd/even and exact goals', () => {
    expect(settleMarket('over_under_0_5', 'Over', s(0, 0), null)).toBe('lost');
    expect(settleMarket('over_under_2_5', 'Over', ft21, null)).toBe('won');
    expect(settleMarket('over_under_5_5', 'Under', ft21, null)).toBe('won');
    expect(settleMarket('home_total_1_5', 'Over', ft21, null)).toBe('won');
    expect(settleMarket('away_total_0_5', 'Under', ft21, null)).toBe('lost');
    expect(settleMarket('odd_even', 'Odd', ft21, null)).toBe('won');
    expect(settleMarket('exact_goals', '3', ft21, null)).toBe('won');
    expect(settleMarket('exact_goals', '2', ft21, null)).toBe('lost');
    expect(settleMarket('exact_goals', '3+', s(4, 2), null)).toBe('won');
  });

  it('correct score, result combos, clean sheets and win to nil', () => {
    expect(settleMarket('correct_score', '2:1', ft21, null)).toBe('won');
    expect(settleMarket('correct_score', '1:2', ft21, null)).toBe('lost');
    expect(settleMarket('result_btts', '1/Yes', ft21, null)).toBe('won');
    expect(settleMarket('result_btts', '1/No', ft21, null)).toBe('lost');
    expect(settleMarket('result_total_2_5', '1/Over', ft21, null)).toBe('won');
    expect(settleMarket('result_total_3_5', '1/Over', ft21, null)).toBe('lost');
    expect(settleMarket('home_clean_sheet', 'Yes', s(1, 0), null)).toBe('won');
    expect(settleMarket('away_clean_sheet', 'No', s(1, 0), null)).toBe('won');
    expect(settleMarket('home_win_to_nil', 'Yes', s(2, 0), null)).toBe('won');
    expect(settleMarket('away_win_to_nil', 'Yes', s(2, 0), null)).toBe('lost');
  });

  it('Asian handicap (whole lines return the stake on a tie)', () => {
    expect(ahLine('ah_m1_5')).toBe(-1.5);
    expect(ahLine('ah_p0_5')).toBe(0.5);
    expect(ahLine('ah_0')).toBe(0);
    expect(ahKey(-1.5)).toBe('ah_m1_5');
    expect(ahKey(2)).toBe('ah_p2');
    expect(settleMarket('ah_m1_5', '1', s(2, 0), null)).toBe('won');
    expect(settleMarket('ah_m1_5', '1', ft21, null)).toBe('lost');
    expect(settleMarket('ah_m1_5', '2', ft21, null)).toBe('won');
    expect(settleMarket('ah_m1', '1', ft21, null)).toBe('void'); // 2−1 = 1 → tie
    expect(settleMarket('ah_p1', '2', s(1, 1), null)).toBe('lost'); // home +1 wins
  });

  it('half-time markets wait for the half-time score', () => {
    expect(needsHalfTime('htft')).toBe(true);
    expect(settleMarket('1h_1x2', '1', ft21, null)).toBe('needs_ht');
    expect(settleMarket('1h_1x2', '1', ft21, ht10)).toBe('won');
    expect(settleMarket('2h_1x2', 'X', ft21, ht10)).toBe('won'); // 2nd half 1-1
    expect(settleMarket('1h_double_chance', '12', ft21, ht10)).toBe('won');
    expect(settleMarket('over_under_1h_0_5', 'Over', ft21, ht10)).toBe('won');
    expect(settleMarket('over_under_2h_1_5', 'Over', ft21, ht10)).toBe('won');
    expect(settleMarket('1h_btts', 'Yes', ft21, ht10)).toBe('lost');
    expect(settleMarket('2h_btts', 'Yes', ft21, ht10)).toBe('won');
    expect(settleMarket('1h_correct_score', '1:0', ft21, ht10)).toBe('won');
    expect(settleMarket('htft', '1/1', ft21, ht10)).toBe('won');
    expect(settleMarket('htft', 'X/1', ft21, ht10)).toBe('lost');
    expect(settleMarket('highest_half', '2H', ft21, ht10)).toBe('won');
    expect(settleMarket('win_both_halves', '1', ft21, ht10)).toBe('lost'); // 2nd half was a draw
    expect(settleMarket('win_both_halves', '1', s(3, 1), s(1, 0))).toBe('won');
    expect(settleMarket('2h_1x2', '1', s(1, 0), s(2, 0))).toBe('needs_ht'); // impossible data: wait
  });

  it('unknown markets and labels are void, never guessed', () => {
    expect(settleMarket('corners_over_9_5', 'Over', ft21, ht10)).toBe('void');
    expect(settleMarket('correct_score', 'Any other', ft21, null)).toBe('void');
    expect(settleMarket('htft', '1/Z', ft21, ht10)).toBe('void');
  });

  it('groups and orders markets for the match page', () => {
    expect(marketGroup('1x2')).toBe('main');
    expect(marketGroup('over_under_3_5')).toBe('goals');
    expect(marketGroup('htft')).toBe('halves');
    expect(marketGroup('ah_m1_5')).toBe('handicap');
    expect(marketGroup('correct_score')).toBe('score');
    expect(marketGroup('result_total_2_5')).toBe('combos');
    expect(marketGroup('home_clean_sheet')).toBe('specials');
    const keys = ['over_under_3_5', 'btts', 'over_under_0_5', '1x2', 'double_chance', 'over_under_2_5'];
    expect([...keys].sort((a, b) => marketSortKey(a).localeCompare(marketSortKey(b)))).toEqual(['1x2', 'double_chance', 'btts', 'over_under_0_5', 'over_under_2_5', 'over_under_3_5']);
  });

  it('every other API-Football market is a staff market: settled by staff, never guessed from the score', () => {
    expect(staffMarketKey(45)).toBe('af_45');
    expect(isStaffMarket('af_45')).toBe(true);
    expect(isStaffMarket('1x2')).toBe(false);
    expect(isStaffMarket('af_l22')).toBe(true);
    expect(isLiveStaffMarket('af_l22')).toBe(true);
    expect(isLiveStaffMarket('af_45')).toBe(false);
    expect(isStaffMarket('af_')).toBe(false);
    expect(settleMarket('af_45', 'Over 9.5', ft21, ht10)).toBe('staff');
    expect(needsHalfTime('af_45')).toBe(false);
    // Sorted into the tabs by name.
    expect(marketGroup('af_45', 'Corners Over Under')).toBe('corners');
    expect(marketGroup('af_80', 'Cards Over/Under')).toBe('cards');
    expect(marketGroup('af_92', 'Anytime Goal Scorer')).toBe('player');
    expect(marketGroup('af_87', 'Total Shots On Goal')).toBe('team_stats');
    expect(marketGroup('af_20', 'Asian Handicap First Half')).toBe('halves');
    expect(marketGroup('af_30', 'Handicap Result')).toBe('handicap');
    expect(marketGroup('af_16', 'Total - Home')).toBe('goals');
    expect(marketGroup('af_99', 'Penalty Awarded')).toBe('team_stats');
    expect(marketGroup('af_98', 'To Qualify')).toBe('specials');
    // After our own markets of the same tab, in API-Football's order.
    const sort = (keys: string[]) => [...keys].sort((a, b) => marketSortKey(a, 'Total - Home').localeCompare(marketSortKey(b, 'Total - Home')));
    expect(sort(['af_100', 'over_under_2_5', 'af_16', '1x2'])).toEqual(['1x2', 'over_under_2_5', 'af_16', 'af_100']);
  });
});

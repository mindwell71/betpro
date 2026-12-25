import { describe, expect, it } from 'vitest';
import { autoSettle, samePlayer, type MatchFacts } from './auto-settle';

// Home 2–1 (HT 1–0). Corners 6–3, yellows 2–3, reds 0–1, shots on goal 7–4.
const facts = (over: Partial<MatchFacts> = {}): MatchFacts => ({
  ft: { home: 2, away: 1 },
  ht: { home: 1, away: 0 },
  stats: [
    { type: 'Corner Kicks', home: '6', away: '3' },
    { type: 'Yellow Cards', home: '2', away: '3' },
    { type: 'Red Cards', home: '0', away: '1' },
    { type: 'Shots on Goal', home: '7', away: '4' },
    { type: 'Fouls', home: '12', away: '9' },
    { type: 'Offsides', home: '1', away: '2' },
  ],
  events: [
    { minute: 12, side: 'home', type: 'goal', player: 'M. Salah' },
    { minute: 50, side: 'away', type: 'penalty', player: 'B. Saka' },
    { minute: 61, side: 'away', type: 'red', player: 'D. Rice' },
    { minute: 90, extra: 3, side: 'home', type: 'goal', player: 'D. Nunez' },
  ],
  players: { home: ['Mohamed Salah', 'Darwin Nunez', 'Virgil van Dijk'], away: ['Bukayo Saka', 'Declan Rice', 'Martin Odegaard'] },
  extraTime: false,
  ...over,
});

describe('corners, cards and shots', () => {
  it('settles totals, team totals, 1x2 and handicaps on corners', () => {
    expect(autoSettle('Corners Over Under', 'Over 8.5', facts())).toBe('won');
    expect(autoSettle('Corners Over Under', 'Under 8.5', facts())).toBe('lost');
    expect(autoSettle('Corners Over Under', 'Over 9', facts())).toBe('void'); // whole line hit: stake back
    expect(autoSettle('Total Corners (3 way)', 'Over 9', facts())).toBe('lost'); // "Exactly 9" is its own option
    expect(autoSettle('Total Corners (3 way)', 'Exactly 9', facts())).toBe('won');
    expect(autoSettle('Home Corners Over/Under', 'Over 5.5', facts())).toBe('won');
    expect(autoSettle('Away Corners Over/Under', 'Over 3.5', facts())).toBe('lost');
    expect(autoSettle('Corners 1x2', 'Home', facts())).toBe('won');
    expect(autoSettle('Corners 1x2', 'Draw', facts())).toBe('lost');
    expect(autoSettle('Corners Asian Handicap', 'Home -2.5', facts())).toBe('won');
    expect(autoSettle('Corners Asian Handicap', 'Away +2.5', facts())).toBe('lost');
    expect(autoSettle('Corners Asian Handicap', 'Home -3', facts())).toBe('void');
    expect(autoSettle('Corners Asian Handicap', 'Home -2.75', facts())).toBe('half_won'); // half on −2.5 wins, half on −3 void
  });

  it('counts cards as yellow + red, and red-card markets', () => {
    expect(autoSettle('Cards Over/Under', 'Over 5.5', facts())).toBe('won'); // 2+3+0+1 = 6
    expect(autoSettle('Cards Over/Under', 'Under 5.5', facts())).toBe('lost');
    expect(autoSettle('Home Team Total Cards', 'Over 2.5', facts())).toBe('lost');
    expect(autoSettle('Away Team Total Cards', 'Over 3.5', facts())).toBe('won');
    expect(autoSettle('RCARD', 'Yes', facts())).toBe('won');
    expect(autoSettle('Red Card', 'No', facts())).toBe('lost');
    expect(autoSettle('Cards European Handicap', 'Home -1', facts())).toBeNull(); // not settled automatically
  });

  it('shots on target, fouls and offsides', () => {
    expect(autoSettle('Total ShotOnGoal', 'Over 10.5', facts())).toBe('won');
    expect(autoSettle('Home Total ShotOnGoal', 'Under 6.5', facts())).toBe('lost');
    expect(autoSettle('Away Total ShotOnGoal', 'Over 3.5', facts())).toBe('won');
    expect(autoSettle('Total Fouls', 'Under 20.5', facts())).toBe('lost');
    expect(autoSettle('Offsides Over/Under', 'Over 2.5', facts())).toBe('won');
  });

  it('waits for staff when statistics are missing or the match went to extra time', () => {
    expect(autoSettle('Corners Over Under', 'Over 8.5', facts({ stats: null }))).toBeNull();
    expect(autoSettle('Corners Over Under', 'Over 8.5', facts({ stats: [] }))).toBeNull();
    expect(autoSettle('Corners Over Under', 'Over 8.5', facts({ extraTime: true }))).toBeNull();
    expect(autoSettle('Total Corners (1st Half)', 'Over 4.5', facts())).toBeNull(); // half statistics are not in the data
    expect(autoSettle('Corners Over Under', 'Banana', facts())).toBeNull();
  });
});

describe('goal scorers', () => {
  it('first, last and anytime scorer; own goals and players who did not play', () => {
    expect(samePlayer('M. Salah', 'Mohamed Salah')).toBe(true);
    expect(samePlayer('M. Salah', 'Mo Salah')).toBe(true);
    expect(samePlayer('M. Salah', 'A. Salah')).toBe(false);
    expect(autoSettle('First Goal Scorer', 'Mohamed Salah', facts())).toBe('won');
    expect(autoSettle('First Goal Scorer', 'Darwin Nunez', facts())).toBe('lost');
    expect(autoSettle('Last Goal Scorer', 'Darwin Nunez', facts())).toBe('won');
    expect(autoSettle('Anytime Goal Scorer', 'Bukayo Saka', facts())).toBe('won');
    expect(autoSettle('Anytime Goal Scorer', 'Martin Odegaard', facts())).toBe('lost');
    expect(autoSettle('Anytime Goal Scorer', 'Erling Haaland', facts())).toBe('void'); // did not play
    expect(autoSettle('Anytime Goal Scorer', 'Erling Haaland', facts({ players: null }))).toBeNull();
    expect(autoSettle('Anytime Goal Scorer', 'No goalscorer', facts())).toBe('lost');
  });

  it('own goals never count for a scorer, and the goal list must match the score', () => {
    const og = facts({
      ft: { home: 1, away: 0 },
      events: [
        { minute: 30, side: 'away', type: 'own_goal', player: 'D. Rice' },
        { minute: 70, side: 'home', type: 'missed_penalty', player: 'M. Salah' },
      ],
    });
    expect(autoSettle('Anytime Goal Scorer', 'Declan Rice', og)).toBe('lost');
    expect(autoSettle('First Goal Scorer', 'No goalscorer', og)).toBe('won');
    expect(autoSettle('Team To Score First', 'Home', og)).toBe('won');
    expect(autoSettle('Own Goal', 'Yes', og)).toBe('won');
    // Events that do not add up to the score: unknown, staff decide.
    expect(autoSettle('Team To Score First', 'Home', facts({ ft: { home: 3, away: 1 } }))).toBeNull();
  });

  it('ignores goals in extra time', () => {
    const et = facts({ events: [...facts().events!, { minute: 105, side: 'away', type: 'goal', player: 'M. Odegaard' }] });
    expect(autoSettle('Anytime Goal Scorer', 'Martin Odegaard', et)).toBe('lost');
    expect(autoSettle('Team To Score Last', 'Home', et)).toBe('won');
  });
});

describe('other goal markets', () => {
  it('team to score first/last, team to score, exact goals, winning margin, odd/even', () => {
    expect(autoSettle('Team To Score First', 'Home', facts())).toBe('won');
    expect(autoSettle('Team To Score Last', 'Away', facts())).toBe('lost');
    expect(autoSettle('Team To Score First', 'Draw', facts({ ft: { home: 0, away: 0 }, events: [] }))).toBe('won');
    expect(autoSettle('Home Team Score a Goal', 'Yes', facts())).toBe('won');
    expect(autoSettle('Away Team Score a Goal', 'No', facts())).toBe('lost');
    expect(autoSettle('Home Team Exact Goals Number', '2', facts())).toBe('won');
    expect(autoSettle('Away Team Exact Goals Number', '0', facts())).toBe('lost');
    expect(autoSettle('Away Team Exact Goals Number', 'more 2', facts())).toBeNull(); // unclear wording without the options: staff
    expect(autoSettle('Away Team Exact Goals Number', 'more 2', facts(), { options: ['0', '1', '2', 'more 2'] })).toBe('lost'); // "2" is offered: more 2 = 3+
    expect(autoSettle('Winning Margin', 'Home by 1', facts())).toBe('won');
    expect(autoSettle('Winning Margin', 'Away by 1', facts())).toBe('lost');
    expect(autoSettle('Winning Margin', 'Draw', facts())).toBe('lost');
    expect(autoSettle('Home Odd/Even', 'Even', facts())).toBe('won');
    expect(autoSettle('Away Odd/Even', 'Even', facts())).toBe('lost');
    expect(autoSettle('Total Goals/Both Teams To Score', 'o/yes 2.5', facts())).toBe('won');
    expect(autoSettle('Total Goals/Both Teams To Score', 'u/no 2.5', facts())).toBe('lost');
    expect(autoSettle('Total Goals (3 way)', 'Exactly 3', facts())).toBe('won');
    expect(autoSettle('To Win Either Half', 'Home', facts())).toBe('won');
    expect(autoSettle('To Win Either Half', 'Away', facts())).toBe('lost'); // halves 1–0 and 1–1
    expect(autoSettle('Home win both halves', 'Yes', facts())).toBe('lost');
  });

  it('leaves part-of-match markets to staff', () => {
    expect(autoSettle('First 10 min Winner', 'Home', facts())).toBeNull();
    expect(autoSettle('Some New Market', 'Yes', facts())).toBeNull();
  });
});

describe('quarter lines and half results', () => {
  it('Asian handicap on goals (whole and quarter lines) from the "(more lines)" market', () => {
    // Home 2–1
    expect(autoSettle('Asian Handicap (more lines)', 'Home -1', facts())).toBe('void');
    expect(autoSettle('Asian Handicap', 'Home -1.25', facts())).toBe('half_lost'); // −1 void, −1.5 lost
    expect(autoSettle('Asian Handicap', 'Home -0.75', facts())).toBe('half_won'); // −0.5 won, −1 void
    expect(autoSettle('Asian Handicap', 'Away +0.25', facts())).toBe('lost');
    expect(autoSettle('Asian Handicap', 'Away +1.25', facts())).toBe('half_won'); // +1 void, +1.5 won
    expect(autoSettle('Asian Handicap', 'Home -1.25', facts(), { live: true })).toBeNull(); // in-play: staff
  });

  it('goal totals on whole and quarter lines', () => {
    // 3 goals
    expect(autoSettle('Goals Over/Under (more lines)', 'Over 3', facts())).toBe('void');
    expect(autoSettle('Goals Over/Under', 'Over 2.75', facts())).toBe('half_won'); // 2.5 won, 3 void
    expect(autoSettle('Goals Over/Under', 'Under 3.25', facts())).toBe('half_won'); // 3 void, 3.5 won
    expect(autoSettle('Goals Over/Under', 'Over 3.25', facts())).toBe('half_lost');
    expect(autoSettle('Total - Home', 'Over 1.75', facts())).toBe('half_won'); // home 2: 1.5 won, 2 void
    expect(autoSettle('Total - Away', 'Under 0.75', facts())).toBe('half_lost'); // away 1: 0.5 lost, 1 void
  });
});

describe('goal markets for one half (settled from the half-time and full-time score)', () => {
  // Half-time 1–0, full time 2–1: second half 1–1.
  const f = facts();
  it('half totals, team goals and both teams to score', () => {
    expect(autoSettle('Goals Over/Under - Second Half', 'Over 1.5', f)).toBe('won');
    expect(autoSettle('Goal Line (1st Half)', 'Under 1', f)).toBe('void');
    expect(autoSettle('Goal Line (1st Half)', 'Over 0.75', f)).toBe('half_won');
    expect(autoSettle('Home Team Total Goals(1st Half)', 'Over 0.5', f)).toBe('won');
    expect(autoSettle('Away Team Total Goals(1st Half)', 'Over 0.5', f)).toBe('lost');
    expect(autoSettle('Away Team Total Goals(2nd Half)', 'Under 1.5', f)).toBe('won');
    expect(autoSettle('Both Teams To Score - Second Half', 'Yes', f)).toBe('won');
    expect(autoSettle('Both Teams Score - First Half', 'Yes', f)).toBe('lost');
    expect(autoSettle('Home Team Score a Goal (2nd Half)', 'Yes', f)).toBe('won');
    expect(autoSettle('Away Team Score a Goal (1st Half)', 'No', f)).toBe('won');
  });
  it('half results, correct score, exact goals, odd/even, double chance and draw no bet', () => {
    expect(autoSettle('Second Half Exact Goals Number', '2', f)).toBe('won');
    expect(autoSettle('Exact Goals Number - First Half', '0', f)).toBe('lost');
    expect(autoSettle('Correct Score - Second Half', '1:1', f)).toBe('won');
    expect(autoSettle('Odd/Even - Second Half', 'Even', f)).toBe('won');
    expect(autoSettle('Double Chance - Second Half', 'Home/Away', f)).toBe('lost');
    expect(autoSettle('Draw No Bet (2nd Half)', 'Home', f)).toBe('void');
    expect(autoSettle('Draw No Bet (1st Half)', 'Home', f)).toBe('won');
    expect(autoSettle('Asian Handicap First Half', 'Away +0.5', f)).toBe('lost');
    expect(autoSettle('Asian Handicap First Half', 'Away +0.5', f, { live: true })).toBeNull();
  });
  it('half-time combos and scoring in both halves', () => {
    expect(autoSettle('Halftime Result/Total Goals', 'Home/Over 0.5', f)).toBe('won');
    expect(autoSettle('Halftime Result/Total Goals', 'Draw/Under 1.5', f)).toBe('lost');
    expect(autoSettle('Halftime Result/Both Teams Score', 'Home/No', f)).toBe('won');
    expect(autoSettle('Home team will score in both halves', 'Yes', f)).toBe('won');
    expect(autoSettle('Away team will score in both halves', 'Yes', f)).toBe('lost');
    expect(autoSettle('Both Teams To Score in Both Halves', 'No', f)).toBe('won');
    expect(autoSettle('To Score In Both Halves By Teams', 'Home', f)).toBe('won');
  });
  it('never guesses: unknown half-time score, minutes and next-goal markets stay with staff', () => {
    expect(autoSettle('Goals Over/Under - Second Half', 'Over 1.5', facts({ ht: null }))).toBeNull();
    expect(autoSettle('Goals Over/Under - Second Half', 'Over 1.5', facts({ ht: { home: 3, away: 0 } }))).toBeNull(); // does not fit 2–1
    expect(autoSettle('First 10 min Winner', 'Home', f)).toBeNull();
    expect(autoSettle('Next Goal', 'Home', f)).toBeNull();
    expect(autoSettle('Total Corners (1st Half)', 'Over 4.5', f)).toBeNull();
  });
});

describe('goal and correct score markets settle automatically', () => {
  it('correct score for the match and each half, including "Other"', () => {
    expect(autoSettle('Exact Score', '2:1', facts())).toBe('won');
    expect(autoSettle('Correct Score', '1-1', facts())).toBe('lost');
    expect(autoSettle('Final Score', '2 - 1', facts(), { live: true })).toBe('won');
    expect(autoSettle('Correct Score - First Half', '1:0', facts())).toBe('won');
    expect(autoSettle('Correct Score - Second Half', '1:1', facts())).toBe('won');
    expect(autoSettle('Correct Score', 'Any Other', facts(), { options: ['1:0', '2:1', 'Any Other'] })).toBe('lost');
    expect(autoSettle('Correct Score', 'Any Other', facts(), { options: ['1:0', '1:1', 'Any Other'] })).toBe('won');
    expect(autoSettle('Correct Score', 'Any Other', facts())).toBeNull(); // without the offered scores: staff
  });
  it('both teams to score, odd/even, clean sheet, win to nil', () => {
    expect(autoSettle('Both Teams Score', 'Yes', facts())).toBe('won');
    expect(autoSettle('Both Teams to Score', 'No', facts(), { live: true })).toBe('lost');
    expect(autoSettle('Odd/Even', 'Odd', facts())).toBe('won');
    expect(autoSettle('Goals Odd/Even', 'Even', facts())).toBe('lost');
    expect(autoSettle('Clean Sheet - Home', 'Yes', facts())).toBe('lost');
    expect(autoSettle('Clean Sheet - Away', 'No', facts())).toBe('won');
    expect(autoSettle('Win to Nil - Home', 'No', facts())).toBe('won');
    expect(autoSettle('Win To Nil', 'Neither', facts())).toBe('won');
    expect(autoSettle('Win To Nil', 'Home', facts({ ft: { home: 2, away: 0 }, ht: { home: 1, away: 0 } }))).toBe('won');
  });
  it('exact goals, multigoals, totals, highest scoring half', () => {
    expect(autoSettle('Exact Goals Number', '3', facts())).toBe('won');
    expect(autoSettle('Exact Goals Number', '4+', facts())).toBe('lost');
    expect(autoSettle('How many goals will Home Team score?', '2', facts())).toBe('won');
    expect(autoSettle('Multigoals', '2-3', facts())).toBe('won');
    expect(autoSettle('Home Team Multigoals', '3-4', facts())).toBe('lost');
    expect(autoSettle('Match Goals', 'Over 2.5', facts(), { live: true })).toBe('won');
    expect(autoSettle('Goals Over/Under', 'Exactly 3', facts())).toBe('won');
    expect(autoSettle('Home Team Goal Line', 'Over 1.5', facts())).toBe('won');
    expect(autoSettle('Highest Scoring Half', '2nd Half', facts())).toBe('won'); // 1 goal before half-time, 2 after
    expect(autoSettle('Home Highest Scoring Half', '1st Half', facts())).toBe('lost'); // home 1 and 1
  });
  it('result with both teams to score / total goals, draw no bet, double chance, HT/FT', () => {
    expect(autoSettle('Results/Both Teams Score', 'Home/Yes', facts())).toBe('won');
    expect(autoSettle('Result / Both Teams To Score', 'Draw/Yes', facts())).toBe('lost');
    expect(autoSettle('Result/Total Goals', 'Home/Over 2.5', facts())).toBe('won');
    expect(autoSettle('Draw No Bet', 'Away', facts())).toBe('lost');
    expect(autoSettle('Draw No Bet', 'Home', facts({ ft: { home: 1, away: 1 } }))).toBe('void');
    expect(autoSettle('Double Chance', 'Home/Draw', facts())).toBe('won');
    expect(autoSettle('Double Chance', 'X2', facts())).toBe('lost');
    expect(autoSettle('Half Time/Full Time', 'Home/Home', facts())).toBe('won');
    expect(autoSettle('HT/FT', 'Draw/Home', facts())).toBe('lost');
  });
  it('which team scores the 2nd goal, from the order of goals', () => {
    expect(autoSettle('Which team will score the 2nd goal?', 'Away', facts())).toBe('won');
    expect(autoSettle('Which team will score the 3rd goal?', 'Home', facts())).toBe('won');
    expect(autoSettle('Which team will score the 4th goal?', 'No goal', facts())).toBe('won');
    expect(autoSettle('Which team will score the 2nd goal?', 'Away', facts({ events: null }))).toBeNull(); // no goal list: staff
  });
});

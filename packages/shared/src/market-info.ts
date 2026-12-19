/**
 * Plain-language explanation of every betting market, shown when a player taps the ⓘ next to a
 * market's name. Markets BetProStar settles by rule are explained by key; markets imported from the
 * odds feed under their own names (corners, cards, goal scorers…) are explained by their name.
 * Football results count the 90 minutes plus stoppage time only (no extra time or penalties).
 */

const FT = 'Counts the 90 minutes plus stoppage time; extra time and penalties do not count.';
const HALF1 = 'Counts the first half only, including its stoppage time.';
const HALF2 = 'Counts the second half only (goals after half time), including its stoppage time.';

const line = (key: string, prefix: string): number | null => {
  const m = new RegExp(`^${prefix}_(\\d{1,2})_5$`).exec(key);
  return m ? Number(m[1]) + 0.5 : null;
};
const overUnderText = (what: string, l: number | null, when: string) =>
  l === null
    ? `Bet on whether ${what} will be over or under the line shown. Over wins if more goals are scored than the line; Under wins if fewer. ${when}`
    : `Bet on whether ${what} will be over or under ${l}. Over ${l} wins with ${Math.ceil(l)} or more goals; Under ${l} wins with ${Math.floor(l)} or fewer. ${when}`;

const BY_KEY: Record<string, string> = {
  '1x2': `Pick the result of the match: 1 = home team wins, X = draw, 2 = away team wins. ${FT}`,
  double_chance: `Cover two of the three results with one bet: 1X = home win or draw, 12 = either team wins (no draw), X2 = draw or away win. ${FT}`,
  dnb: `Pick the home (1) or away (2) team to win. If the match ends in a draw, your stake is returned. ${FT}`,
  btts: `Yes wins if both teams score at least one goal each. No wins if at least one team does not score. ${FT}`,
  correct_score: `Pick the exact final score, e.g. 2:1 means the home team scores 2 and the away team 1. ${FT}`,
  odd_even: `Odd wins if the total number of goals is odd (1, 3, 5…). Even wins if it is even (0, 2, 4…); 0:0 counts as even. ${FT}`,
  result_btts: `Pick the match result (1, X or 2) and whether both teams score (Yes or No). Both parts must be right to win. ${FT}`,
  home_clean_sheet: `Yes wins if the home team does not concede a goal. No wins if the away team scores. ${FT}`,
  away_clean_sheet: `Yes wins if the away team does not concede a goal. No wins if the home team scores. ${FT}`,
  home_win_to_nil: `Yes wins if the home team wins without conceding a goal (e.g. 1:0, 2:0). Anything else wins for No. ${FT}`,
  away_win_to_nil: `Yes wins if the away team wins without conceding a goal (e.g. 0:1, 0:2). Anything else wins for No. ${FT}`,
  exact_goals: `Pick the exact total number of goals both teams score together. "X or more" wins with that many goals or more. ${FT}`,
  '1h_1x2': `Pick the result of the first half: 1 = home team leads at half time, X = level, 2 = away team leads. ${HALF1}`,
  '2h_1x2': `Pick which team scores more in the second half: 1 = home, X = same number of goals, 2 = away. First-half goals do not count. ${HALF2}`,
  '1h_double_chance': `Cover two of the three half-time results: 1X, 12 or X2. ${HALF1}`,
  '1h_btts': `Yes wins if both teams score in the first half. ${HALF1}`,
  '2h_btts': `Yes wins if both teams score in the second half. ${HALF2}`,
  '1h_correct_score': `Pick the exact score at half time. ${HALF1}`,
  '1h_odd_even': `Odd or even number of goals in the first half; 0 counts as even. ${HALF1}`,
  htft: `Pick the result at half time AND at full time, e.g. "1/1" = home team leads at half time and wins; "X/2" = level at half time, away team wins. Both must be right.`,
  highest_half: `Pick the half with more goals: 1st half, 2nd half, or Equal if both halves have the same number of goals. ${FT}`,
  win_both_halves: `Pick a team that scores more goals than its opponent in BOTH the first half and the second half. ${FT}`,
};

/** Explanations for feed markets, matched on the market's name (first match wins). */
const BY_NAME: [RegExp, string][] = [
  [/asian\s*handicap|^handicap/i, 'The chosen team starts with the goals shown added (+) or taken away (−). Your pick wins if it is ahead after the handicap is applied. On a whole-number line, a tie after the handicap returns your stake.'],
  [/european\s*handicap|3.?way\s*handicap/i, 'The handicap shown is added to one team\'s score, then you pick home win, draw or away win on the adjusted score. A draw after the handicap is its own outcome.'],
  [/corner/i, 'Bets on corner kicks (the number of corners, who gets more, or over/under a line). Only corners actually taken count.'],
  [/card|booking/i, 'Bets on yellow and red cards shown to players on the pitch (how many, or who gets more). Cards to coaches or substitutes on the bench do not count.'],
  [/first\s*goal\s*scorer|first\s*scorer/i, 'Pick the player who scores the first goal of the match. Own goals do not count for a player. If your player does not play, your stake is returned.'],
  [/last\s*goal\s*scorer|last\s*scorer/i, 'Pick the player who scores the last goal of the match. Own goals do not count for a player.'],
  [/anytime|goal\s*scorer|scorer/i, 'Pick a player to score at least one goal at any time in the match. Own goals do not count for a player.'],
  [/first\s*team\s*to\s*score|team\s*to\s*score\s*first|to\s*score\s*first/i, 'Pick the team that scores the first goal. "No goal" wins if the match ends 0:0.'],
  [/last\s*team\s*to\s*score|team\s*to\s*score\s*last/i, 'Pick the team that scores the last goal. "No goal" wins if the match ends 0:0.'],
  [/next\s*goal/i, 'Pick the team that scores the next goal from the moment you bet. "No goal" wins if no more goals are scored.'],
  [/race\s*to/i, 'Pick the team that reaches the stated number of goals first.'],
  [/penalt/i, 'Bets on penalties awarded or scored during normal time. A penalty shoot-out does not count.'],
  [/offside/i, 'Bets on the number of offsides given by the referee.'],
  [/throw.?in/i, 'Bets on the number of throw-ins.'],
  [/goal\s*kick/i, 'Bets on the number of goal kicks.'],
  [/foul/i, 'Bets on the number of fouls given by the referee.'],
  [/shot/i, 'Bets on shots (or shots on target), as counted in the official match statistics.'],
  [/clean\s*sheet/i, 'Yes wins if the named team does not concede a goal.'],
  [/win\s*to\s*nil/i, 'Yes wins if the named team wins without conceding a goal.'],
  [/both\s*teams\s*(to\s*)?score/i, 'Yes wins if both teams score at least one goal in the period named.'],
  [/correct\s*score|exact\s*score/i, 'Pick the exact score in the period named.'],
  [/odd.?even/i, 'Odd or even number of goals in the period named; 0 counts as even.'],
  [/over.?under|total/i, 'Over wins if more than the line is reached in the period named; Under wins if fewer.'],
  [/double\s*chance/i, 'Cover two of the three results with one bet in the period named.'],
  [/draw\s*no\s*bet/i, 'Pick a team to win; a draw returns your stake.'],
  [/half.?time.*full.?time|ht.?ft/i, 'Pick the result at half time and at full time. Both must be right.'],
  [/1st\s*half|first\s*half/i, 'A bet on what happens in the first half only.'],
  [/2nd\s*half|second\s*half/i, 'A bet on what happens in the second half only.'],
  [/minute|interval|\d+\s*min/i, 'A bet on what happens within the time window named in the market.'],
  [/winner|result|1x2/i, 'Pick the winner or result described by the market.'],
];

/** The explanation shown under a market's ⓘ button. Always returns some text. */
export function marketInfo(key: string, name = ''): string {
  if (BY_KEY[key]) return BY_KEY[key]!;
  let l: number | null;
  if ((l = line(key, 'over_under')) !== null) return overUnderText('the total number of goals scored by both teams', l, FT);
  if ((l = line(key, 'over_under_1h')) !== null) return overUnderText('the number of goals in the first half', l, HALF1);
  if ((l = line(key, 'over_under_2h')) !== null) return overUnderText('the number of goals in the second half', l, HALF2);
  if ((l = line(key, 'home_total')) !== null) return overUnderText('the number of goals scored by the home team', l, FT);
  if ((l = line(key, 'away_total')) !== null) return overUnderText('the number of goals scored by the away team', l, FT);
  if (key === 'over_under') return overUnderText('the total number of goals scored by both teams', null, FT);
  if (key === 'over_under_1h') return overUnderText('the number of goals in the first half', null, HALF1);
  if (key === 'over_under_2h') return overUnderText('the number of goals in the second half', null, HALF2);
  if (key === 'home_total') return overUnderText('the number of goals scored by the home team', null, FT);
  if (key === 'away_total') return overUnderText('the number of goals scored by the away team', null, FT);
  if ((l = line(key, 'result_total')) !== null)
    return `Pick the match result (1, X or 2) and whether the total goals will be over or under ${l}. Both parts must be right to win. ${FT}`;
  if (/^ah_/.test(key)) return BY_NAME[0]![1] + ` ${FT}`;
  const hit = BY_NAME.find(([re]) => re.test(name));
  if (hit) return hit[1];
  return 'Pick one of the options shown. Your bet wins if that option is the official outcome of this market for the match.';
}

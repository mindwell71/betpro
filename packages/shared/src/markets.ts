/**
 * Every market BetProStar offers, and how each is settled.
 *
 * Markets with a rule below are settled automatically from the full-time (90 minutes) and half-time
 * scores. Every other market API-Football offers (corners, cards, goal scorers, who scores first…) is
 * imported as a "staff market" (key "af_<API-Football bet id>"): its result is entered by staff in the
 * admin panel after the match, and it is voided (stake returned) if nobody does in time.
 *
 * Keys: the original ones stay as they were ('1x2', 'double_chance', 'btts', 'over_under_2_5'…);
 * new ones follow the same pattern, with goal lines written as "<n>_5" (2.5 → 2_5) and handicap lines
 * as "m"/"p" + number ("ah_m1_5" = Asian handicap, home −1.5).
 */
import type { SelectionOutcome } from './betting';

export interface Score {
  home: number;
  away: number;
}

/** A goal line from the end of a key: "…_2_5" → 2.5. */
function lineOf(key: string, prefix: string): number | null {
  const m = new RegExp(`^${prefix}_(\\d{1,2})_5$`).exec(key);
  return m ? Number(m[1]) + 0.5 : null;
}
export const lineKey = (prefix: string, line: number) => `${prefix}_${Math.floor(line)}_5`;

/** Asian handicap line (for the home team) from "ah_m1_5" / "ah_p0_5" / "ah_0" / "ah_m2". */
export function ahLine(key: string): number | null {
  const m = /^ah_(?:(m|p)(\d{1,2})(_5)?|0)$/.exec(key);
  if (!m) return null;
  if (key === 'ah_0') return 0;
  const v = Number(m[2]) + (m[3] ? 0.5 : 0);
  return m[1] === 'm' ? -v : v;
}
export function ahKey(homeLine: number): string {
  if (homeLine === 0) return 'ah_0';
  const abs = Math.abs(homeLine);
  return `ah_${homeLine < 0 ? 'm' : 'p'}${Math.floor(abs)}${abs % 1 ? '_5' : ''}`;
}

const result = (s: Score): '1' | 'X' | '2' => (s.home > s.away ? '1' : s.home < s.away ? '2' : 'X');
const yesNo = (cond: boolean, label: string): SelectionOutcome => (label === 'Yes' ? (cond ? 'won' : 'lost') : label === 'No' ? (cond ? 'lost' : 'won') : 'void');
const overUnder = (goals: number, line: number, label: string): SelectionOutcome =>
  label === 'Over' ? (goals > line ? 'won' : 'lost') : label === 'Under' ? (goals > line ? 'lost' : 'won') : 'void';
const oneX2 = (s: Score, label: string): SelectionOutcome => (['1', 'X', '2'].includes(label) ? (label === result(s) ? 'won' : 'lost') : 'void');
const doubleChance = (s: Score, label: string): SelectionOutcome => (['1X', '12', 'X2'].includes(label) ? (label.includes(result(s)) ? 'won' : 'lost') : 'void');
const oddEven = (n: number, label: string): SelectionOutcome => (label === 'Odd' ? (n % 2 === 1 ? 'won' : 'lost') : label === 'Even' ? (n % 2 === 0 ? 'won' : 'lost') : 'void');
const exactScore = (s: Score, label: string): SelectionOutcome => {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(label);
  return m ? (Number(m[1]) === s.home && Number(m[2]) === s.away ? 'won' : 'lost') : 'void';
};

/**
 * Markets settled by staff (no automatic rule): "af_<API-Football bet id>" from pre-match odds,
 * "af_l<bet id>" from in-play odds (in-play bet ids differ from pre-match ones).
 */
export function isStaffMarket(key: string): boolean {
  return /^af_l?\d{1,6}$/.test(key);
}
/** A staff market from the in-play odds feed (offered while the match is live). */
export function isLiveStaffMarket(key: string): boolean {
  return /^af_l\d{1,6}$/.test(key);
}
export const staffMarketKey = (betId: number) => `af_${betId}`;
export const liveStaffMarketKey = (betId: number) => `af_l${betId}`;

/** True when the market needs the half-time score to be settled. */
export function needsHalfTime(key: string): boolean {
  return /^(1h_|2h_)|^htft$|^over_under_(1h|2h)_|^highest_half$|^win_both_halves$/.test(key);
}

/**
 * Result of one selection. `ht` is the half-time score (null if unknown); markets that need it
 * return 'needs_ht' while it is missing. Staff markets return 'staff' (the result comes from staff).
 * Unknown markets or labels are void (stake returned).
 */
export function settleMarket(key: string, label: string, ft: Score, ht: Score | null): SelectionOutcome | 'needs_ht' | 'staff' {
  if (isStaffMarket(key)) return 'staff';
  const goals = ft.home + ft.away;
  let line: number | null;

  // Full-time markets.
  if ((line = lineOf(key, 'over_under')) !== null) return overUnder(goals, line, label);
  if ((line = lineOf(key, 'home_total')) !== null) return overUnder(ft.home, line, label);
  if ((line = lineOf(key, 'away_total')) !== null) return overUnder(ft.away, line, label);
  if ((line = lineOf(key, 'result_total')) !== null) {
    const [r, side] = label.split('/');
    if (!r || !['1', 'X', '2'].includes(r) || (side !== 'Over' && side !== 'Under')) return 'void';
    return r === result(ft) && overUnder(goals, line, side) === 'won' ? 'won' : 'lost';
  }
  const ah = ahLine(key);
  if (ah !== null) {
    // Asian handicap (whole and half lines only): a draw after the handicap returns the stake.
    if (label !== '1' && label !== '2') return 'void';
    const diff = ft.home + ah - ft.away;
    if (diff === 0) return 'void';
    return (diff > 0) === (label === '1') ? 'won' : 'lost';
  }
  switch (key) {
    case '1x2':
      return oneX2(ft, label);
    case 'double_chance':
      return doubleChance(ft, label);
    case 'btts':
      return yesNo(ft.home > 0 && ft.away > 0, label);
    case 'dnb': {
      if (label !== '1' && label !== '2') return 'void';
      const r = result(ft);
      return r === 'X' ? 'void' : r === label ? 'won' : 'lost';
    }
    case 'correct_score':
      return exactScore(ft, label);
    case 'odd_even':
      return oddEven(goals, label);
    case 'result_btts': {
      const [r, b] = label.split('/');
      if (!r || !['1', 'X', '2'].includes(r) || (b !== 'Yes' && b !== 'No')) return 'void';
      return r === result(ft) && yesNo(ft.home > 0 && ft.away > 0, b) === 'won' ? 'won' : 'lost';
    }
    case 'home_clean_sheet':
      return yesNo(ft.away === 0, label);
    case 'away_clean_sheet':
      return yesNo(ft.home === 0, label);
    case 'home_win_to_nil':
      return yesNo(ft.home > ft.away && ft.away === 0, label);
    case 'away_win_to_nil':
      return yesNo(ft.away > ft.home && ft.home === 0, label);
    case 'exact_goals': {
      const m = /^(\d{1,2})(\+)?$/.exec(label);
      if (!m) return 'void';
      const n = Number(m[1]);
      return (m[2] ? goals >= n : goals === n) ? 'won' : 'lost';
    }
  }

  // Half-time markets.
  if (!needsHalfTime(key)) return 'void';
  if (!ht) return 'needs_ht';
  const h2: Score = { home: ft.home - ht.home, away: ft.away - ht.away };
  if (h2.home < 0 || h2.away < 0) return 'needs_ht'; // inconsistent data: wait for a correction
  if ((line = lineOf(key, 'over_under_1h')) !== null) return overUnder(ht.home + ht.away, line, label);
  if ((line = lineOf(key, 'over_under_2h')) !== null) return overUnder(h2.home + h2.away, line, label);
  switch (key) {
    case '1h_1x2':
      return oneX2(ht, label);
    case '2h_1x2':
      return oneX2(h2, label);
    case '1h_double_chance':
      return doubleChance(ht, label);
    case '1h_btts':
      return yesNo(ht.home > 0 && ht.away > 0, label);
    case '2h_btts':
      return yesNo(h2.home > 0 && h2.away > 0, label);
    case '1h_correct_score':
      return exactScore(ht, label);
    case '1h_odd_even':
      return oddEven(ht.home + ht.away, label);
    case 'htft': {
      const [a, b] = label.split('/');
      if (!a || !b || !['1', 'X', '2'].includes(a) || !['1', 'X', '2'].includes(b)) return 'void';
      return a === result(ht) && b === result(ft) ? 'won' : 'lost';
    }
    case 'highest_half': {
      const first = ht.home + ht.away;
      const second = h2.home + h2.away;
      const r = first > second ? '1H' : second > first ? '2H' : 'X';
      return ['1H', '2H', 'X'].includes(label) ? (label === r ? 'won' : 'lost') : 'void';
    }
    case 'win_both_halves':
      if (label === '1') return ht.home > ht.away && h2.home > h2.away ? 'won' : 'lost';
      if (label === '2') return ht.away > ht.home && h2.away > h2.home ? 'won' : 'lost';
      return 'void';
  }
  return 'void';
}

/** Sections of the match page (the tab row players scroll sideways). 'combined' shows the COMBINED tables. */
export type MarketGroup = 'main' | 'combined' | 'goals' | 'halves' | 'handicap' | 'corners' | 'cards' | 'player' | 'team_stats' | 'score' | 'combos' | 'specials';
export const MARKET_GROUPS: { id: MarketGroup; name: string }[] = [
  { id: 'main', name: 'Main' },
  { id: 'combined', name: 'COMBINED' },
  { id: 'goals', name: 'Goals' },
  { id: 'halves', name: 'Halves' },
  { id: 'handicap', name: 'Handicap' },
  { id: 'corners', name: 'Corners' },
  { id: 'cards', name: 'Cards' },
  { id: 'player', name: 'Player' },
  { id: 'team_stats', name: 'Team stats' },
  { id: 'score', name: 'Correct score' },
  { id: 'combos', name: 'Result combos' },
  { id: 'specials', name: 'Specials' },
];

/** Which tab a market from API-Football with no automatic rule goes in, from its name. */
function staffGroup(name: string): MarketGroup {
  const n = name.toLowerCase();
  if (/corner/.test(n)) return 'corners';
  if (/\bcards?\b|booking|red card|yellow/.test(n)) return 'cards';
  if (/scorer|player|assist|\bto score\b|hat.?trick/.test(n)) return 'player';
  if (/shot|offside|foul|possession|throw|goal ?kick|free ?kick|tackle|saves?\b|penalt/.test(n)) return 'team_stats';
  if (/half|1st|2nd|ht\b|minute|interval|period/.test(n)) return 'halves';
  if (/handicap/.test(n)) return 'handicap';
  if (/goal|score|total/.test(n)) return 'goals';
  return 'specials';
}

/** The tab a market belongs in. `name` is needed for markets settled by staff (sorted by their name). */
export function marketGroup(key: string, name = ''): MarketGroup {
  if (isStaffMarket(key)) return staffGroup(name);
  if (['1x2', 'double_chance', 'btts', 'dnb'].includes(key)) return 'main';
  if (key.startsWith('ah_')) return 'handicap';
  if (key === 'correct_score' || key === '1h_correct_score') return 'score';
  if (key === 'result_btts' || key.startsWith('result_total_')) return 'combos';
  if (needsHalfTime(key)) return 'halves';
  if (/^(over_under|home_total|away_total)_\d/.test(key) || key === 'odd_even' || key === 'exact_goals') return 'goals';
  return 'specials';
}

/** Order of markets on the match page (main markets first, lines in order). */
export function marketSortKey(key: string, name = ''): string {
  const g = String(MARKET_GROUPS.findIndex((x) => x.id === marketGroup(key, name))).padStart(2, '0');
  const main = ['1x2', 'double_chance', 'btts', 'dnb'].indexOf(key);
  if (main >= 0) return `${g}-0-${main}`;
  if (isStaffMarket(key)) return `${g}-2-${key.slice(3).padStart(6, '0')}`; // after ours, in API-Football's order
  const num = /(\d{1,2})_5$/.exec(key);
  const ahv = ahLine(key);
  const n = num ? Number(num[1]) : ahv !== null ? ahv + 50 : 99;
  return `${g}-1-${key.replace(/_?[mp]?\d.*$/, '')}-${String(Math.round(n * 10) + 1000).padStart(5, '0')}-${key}`;
}

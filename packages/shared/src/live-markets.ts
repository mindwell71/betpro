/**
 * Which live markets are still worth offering.
 *
 * - An option whose result the live score has already fixed (won or lost whatever happens next,
 *   e.g. "Under 1.5" once two goals are in, or the correct score 0:0 at 1:0) is hidden and refused.
 *   Goals can only go up, so every possible later score is checked against the settlement rules.
 * - First-half markets close when the first half ends.
 * - Admin can keep some kinds of market open after the usual live cutoff minute, up to a later minute.
 */
import { isStaffMarket, needsHalfTime, settleMarket, type Score } from './markets';

export interface LivePhase {
  home: number | null;
  away: number | null;
  /** API-Football short status: 1H, HT, 2H, ... */
  providerStatus: string | null;
  elapsedMinutes?: number | null;
  halftimeHome?: number | null;
  halftimeAway?: number | null;
}

/** How many more goals per team are checked (enough for any real match). */
const MORE = 8;
const FIRST_HALF_OVER = new Set(['HT', '2H', 'ET', 'BT', 'P', 'PEN', 'AET', 'FT']);

const isFirstHalfKey = (k: string) => k.startsWith('1h_') || k.startsWith('over_under_1h');
const isSecondHalfKey = (k: string) => k.startsWith('2h_') || k.startsWith('over_under_2h');

function firstHalfOver(p: LivePhase): boolean {
  const s = (p.providerStatus ?? '').toUpperCase();
  if (s === '1H') return false;
  if (FIRST_HALF_OVER.has(s)) return true;
  return (p.elapsedMinutes ?? 0) > 45 && s !== '';
}

/**
 * True when this option's result can no longer change (or its half is over), so it must not be
 * offered. Unknown cases (staff markets, markets that need a half-time score we don't have) → false.
 */
export function selectionDecided(key: string, label: string, p: LivePhase): boolean {
  if (p.home === null || p.away === null) return false;
  if (isStaffMarket(key)) return false;
  const htOver = firstHalfOver(p);
  if (isFirstHalfKey(key)) {
    if (htOver) return true; // the half is over: betting on it is closed
  }
  const ht: Score | null = htOver && p.halftimeHome != null && p.halftimeAway != null ? { home: p.halftimeHome, away: p.halftimeAway } : null;
  if (isSecondHalfKey(key) && !ht) return false;
  if (!isFirstHalfKey(key) && needsHalfTime(key) && !ht) return false;
  let first: string | null = null;
  for (let i = 0; i <= MORE; i++) {
    for (let j = 0; j <= MORE; j++) {
      const ft = { home: p.home + i, away: p.away + j };
      // First-half markets during the first half: the goals still to come count for the half too.
      const r = settleMarket(key, label, ft, isFirstHalfKey(key) ? ft : ht);
      if (r === 'needs_ht' || r === 'staff') return false;
      if (first === null) first = r;
      else if (r !== first) return false;
    }
  }
  return true;
}

/** True when every option of the market is decided (the market disappears). */
export function marketDecided(key: string, labels: readonly string[], p: LivePhase): boolean {
  return labels.length > 0 && labels.every((l) => selectionDecided(key, l, p));
}

/* ---------------- markets that stay open after the live cutoff ---------------- */

export const LATE_MARKET_GROUPS = {
  result: 'Match result, double chance, draw no bet',
  goals: 'Total goals, team goals, exact goals, odd/even',
  btts: 'Both teams to score',
  correct_score: 'Correct score',
  handicap: 'Handicaps',
  result_goals: 'Result + total goals, result + both teams to score',
  other_live: 'Other in-play markets (next goal, corners, cards…)',
} as const;
export type LateMarketGroup = keyof typeof LATE_MARKET_GROUPS;
export const LATE_MARKET_GROUP_IDS = Object.keys(LATE_MARKET_GROUPS) as LateMarketGroup[];

/** Which group a market belongs to for the "stay open after the cutoff" setting (null = none). */
export function lateGroupOf(key: string): LateMarketGroup | null {
  if (key.startsWith('af_l')) return 'other_live';
  if (isFirstHalfKey(key)) return null;
  if (['1x2', 'double_chance', 'dnb', '2h_1x2'].includes(key)) return 'result';
  if (/^(over_under|home_total|away_total|over_under_2h)_\d/.test(key) || ['exact_goals', 'odd_even', 'home_clean_sheet', 'away_clean_sheet'].includes(key)) return 'goals';
  if (key === 'btts' || key === '2h_btts') return 'btts';
  if (key === 'correct_score') return 'correct_score';
  if (key.startsWith('ah_')) return 'handicap';
  if (key.startsWith('result_total_') || key === 'result_btts' || key === 'home_win_to_nil' || key === 'away_win_to_nil') return 'result_goals';
  return null;
}

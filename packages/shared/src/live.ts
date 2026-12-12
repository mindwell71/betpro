import { lateGroupOf } from './live-markets';

/**
 * Live-betting safety: when a live match's prices must be locked (shown with a padlock and
 * refused by the server). Shared by the match lists, the betting engine and cash out.
 */
export interface LiveState {
  status: string;
  /** API-Football short status: 1H, HT, 2H, ET, BT, P, PEN, AET, FT, SUSP, INT, ABD, ... */
  providerStatus: string | null;
  elapsedMinutes: number | null;
  liveOddsUpdatedAt: Date | null;
  scoreChangedAt: Date | null;
  /** When the last red card was shown (prices lock for a short time after it). */
  redCardAt?: Date | null;
}

export interface LiveRules {
  liveBettingEnabled: boolean;
  liveOddsMaxAgeSeconds: number;
  liveGoalLockSeconds: number;
  liveCutoffMinute: number;
  /** Prices lock for this long after a red card (0 = off). */
  liveRedCardLockSeconds?: number;
  /** Kinds of market that stay open after liveCutoffMinute, up to liveLateCutoffMinute. */
  liveLateMarkets?: readonly string[];
  liveLateCutoffMinute?: number;
}

/** Per-price live rules (see selectionLock). */
export interface SelectionRules {
  /** A team leading by this many goals or more: prices backing it lock (0 = off). */
  liveBigLeadGoals: number;
  /** Live prices below this lock (milli-odds: 1150 = 1.15; 1000 = off). */
  liveMinOddsMilli: number;
}

export type LiveLock = { code: 'live_off' | 'match_stopped' | 'no_clock' | 'closed_late' | 'prices_updating' | 'goal' | 'red_card' | 'big_lead' | 'low_odds'; message: string };

/** Statuses where 90-minute markets are over or the match isn't being played normally. */
const STOPPED = new Set(['ET', 'BT', 'P', 'PEN', 'AET', 'FT', 'SUSP', 'INT', 'ABD', 'AWD', 'WO', 'CANC', 'PST', 'FROZEN']);

/** The minute live betting closes for this market (later for the kinds admin keeps open). */
export function liveCutoffFor(r: LiveRules, marketKey?: string): number {
  if (!marketKey || !r.liveLateMarkets?.length || !r.liveLateCutoffMinute) return r.liveCutoffMinute;
  const g = lateGroupOf(marketKey);
  return g && r.liveLateMarkets.includes(g) ? Math.max(r.liveCutoffMinute, r.liveLateCutoffMinute) : r.liveCutoffMinute;
}

/**
 * null = prices may be used now; otherwise why they are locked. Matches not yet live are never
 * locked here. With `marketKey`, the late cutoff for that kind of market applies.
 */
export function liveLock(e: LiveState, r: LiveRules, now: Date = new Date(), marketKey?: string): LiveLock | null {
  if (e.status !== 'live') return null;
  if (!r.liveBettingEnabled) return { code: 'live_off', message: 'Live betting is switched off right now' };
  if (e.providerStatus && STOPPED.has(e.providerStatus.toUpperCase())) return { code: 'match_stopped', message: 'Betting is closed for this match (extra time, penalties or interrupted)' };
  if (e.elapsedMinutes === null || e.elapsedMinutes === undefined) return { code: 'no_clock', message: 'Waiting for the match clock' };
  if (e.elapsedMinutes >= liveCutoffFor(r, marketKey)) return { code: 'closed_late', message: 'Live betting has closed for this match' };
  if (!e.liveOddsUpdatedAt || now.getTime() - e.liveOddsUpdatedAt.getTime() > r.liveOddsMaxAgeSeconds * 1000) return { code: 'prices_updating', message: 'Prices are being updated' };
  if (e.scoreChangedAt && now.getTime() - e.scoreChangedAt.getTime() < r.liveGoalLockSeconds * 1000) return { code: 'goal', message: 'Goal! Prices are being updated' };
  if (e.redCardAt && r.liveRedCardLockSeconds && now.getTime() - e.redCardAt.getTime() < r.liveRedCardLockSeconds * 1000) return { code: 'red_card', message: 'Red card! Prices are being updated' };
  return null;
}

/** Which result-type options back the home or the away team. */
const BACKS: Record<string, { home: string[]; away: string[] }> = {
  '1x2': { home: ['1'], away: ['2'] },
  double_chance: { home: ['1X', '12'], away: ['X2', '12'] },
  dnb: { home: ['1'], away: ['2'] },
};

/**
 * One live price, on top of liveLock (which covers the whole match): null = it may be bet on.
 * - A team leading by liveBigLeadGoals or more: the options backing it (its win, double chances with
 *   it, draw no bet on it) lock, and unlock by themselves when the lead drops below that.
 * - Any live price below liveMinOddsMilli locks (an outcome that is all but decided).
 */
export function selectionLock(
  key: string,
  label: string,
  odds: number,
  score: { home: number | null; away: number | null },
  r: SelectionRules,
): LiveLock | null {
  if (r.liveBigLeadGoals > 0 && score.home !== null && score.away !== null) {
    const lead = score.home - score.away;
    if (Math.abs(lead) >= r.liveBigLeadGoals) {
      const side = lead > 0 ? 'home' : 'away';
      if (BACKS[key]?.[side].includes(label)) return { code: 'big_lead', message: 'Locked while one team leads by a big margin' };
    }
  }
  if (r.liveMinOddsMilli > 1000 && Math.round(odds * 1000) < r.liveMinOddsMilli) return { code: 'low_odds', message: 'Price too low to offer right now' };
  return null;
}

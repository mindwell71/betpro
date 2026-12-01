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
}

export interface LiveRules {
  liveBettingEnabled: boolean;
  liveOddsMaxAgeSeconds: number;
  liveGoalLockSeconds: number;
  liveCutoffMinute: number;
}

export type LiveLock = { code: 'live_off' | 'match_stopped' | 'no_clock' | 'closed_late' | 'prices_updating' | 'goal'; message: string };

/** Statuses where 90-minute markets are over or the match isn't being played normally. */
const STOPPED = new Set(['ET', 'BT', 'P', 'PEN', 'AET', 'FT', 'SUSP', 'INT', 'ABD', 'AWD', 'WO', 'CANC', 'PST', 'FROZEN']);

/** null = prices may be used now; otherwise why they are locked. Matches not yet live are never locked here. */
export function liveLock(e: LiveState, r: LiveRules, now: Date = new Date()): LiveLock | null {
  if (e.status !== 'live') return null;
  if (!r.liveBettingEnabled) return { code: 'live_off', message: 'Live betting is switched off right now' };
  if (e.providerStatus && STOPPED.has(e.providerStatus.toUpperCase())) return { code: 'match_stopped', message: 'Betting is closed for this match (extra time, penalties or interrupted)' };
  if (e.elapsedMinutes === null || e.elapsedMinutes === undefined) return { code: 'no_clock', message: 'Waiting for the match clock' };
  if (e.elapsedMinutes >= r.liveCutoffMinute) return { code: 'closed_late', message: 'Live betting has closed for this match' };
  if (!e.liveOddsUpdatedAt || now.getTime() - e.liveOddsUpdatedAt.getTime() > r.liveOddsMaxAgeSeconds * 1000) return { code: 'prices_updating', message: 'Prices are being updated' };
  if (e.scoreChangedAt && now.getTime() - e.scoreChangedAt.getTime() < r.liveGoalLockSeconds * 1000) return { code: 'goal', message: 'Goal! Prices are being updated' };
  return null;
}

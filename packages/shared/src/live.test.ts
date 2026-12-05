import { describe, expect, it } from 'vitest';
import { liveLock, selectionLock, type LiveState } from './live';

const rules = { liveBettingEnabled: true, liveOddsMaxAgeSeconds: 20, liveGoalLockSeconds: 60, liveCutoffMinute: 85 };
const now = new Date('2026-12-01T15:00:00Z');
const live = (over: Partial<LiveState> = {}): LiveState => ({
  status: 'live', providerStatus: '2H', elapsedMinutes: 60, liveOddsUpdatedAt: new Date(now.getTime() - 5000), scoreChangedAt: null, ...over,
});

describe('liveLock', () => {
  it('allows fresh prices in normal play, and never locks matches that have not started', () => {
    expect(liveLock(live(), rules, now)).toBeNull();
    expect(liveLock(live({ providerStatus: 'HT', elapsedMinutes: 45 }), rules, now)).toBeNull();
    expect(liveLock({ ...live(), status: 'scheduled', elapsedMinutes: null, liveOddsUpdatedAt: null }, rules, now)).toBeNull();
  });

  it('locks for every unsafe situation', () => {
    expect(liveLock(live(), { ...rules, liveBettingEnabled: false }, now)?.code).toBe('live_off');
    for (const s of ['ET', 'P', 'PEN', 'SUSP', 'INT', 'ABD', 'FT']) expect(liveLock(live({ providerStatus: s }), rules, now)?.code, s).toBe('match_stopped');
    expect(liveLock(live({ elapsedMinutes: null }), rules, now)?.code).toBe('no_clock');
    expect(liveLock(live({ elapsedMinutes: 85 }), rules, now)?.code).toBe('closed_late');
    expect(liveLock(live({ liveOddsUpdatedAt: new Date(now.getTime() - 21_000) }), rules, now)?.code).toBe('prices_updating');
    expect(liveLock(live({ liveOddsUpdatedAt: null }), rules, now)?.code).toBe('prices_updating');
    expect(liveLock(live({ scoreChangedAt: new Date(now.getTime() - 30_000) }), rules, now)?.code).toBe('goal');
    expect(liveLock(live({ scoreChangedAt: new Date(now.getTime() - 61_000) }), rules, now)).toBeNull();
  });
});

describe('selectionLock (each live price)', () => {
  const r = { liveBigLeadGoals: 2, liveMinOddsMilli: 1150 };
  it('a team 2 goals up: the options backing it lock, the rest stay open', () => {
    const up = { home: 3, away: 1 };
    expect(selectionLock('1x2', '1', 1.3, up, r)?.code).toBe('big_lead');
    expect(selectionLock('1x2', 'X', 6, up, r)).toBeNull();
    expect(selectionLock('1x2', '2', 12, up, r)).toBeNull();
    expect(selectionLock('double_chance', '1X', 1.2, up, r)?.code).toBe('big_lead');
    expect(selectionLock('double_chance', '12', 1.2, up, r)?.code).toBe('big_lead');
    expect(selectionLock('double_chance', 'X2', 3, up, r)).toBeNull();
    expect(selectionLock('dnb', '1', 1.2, up, r)?.code).toBe('big_lead');
    // Away team 2 up locks the away side.
    expect(selectionLock('1x2', '2', 1.4, { home: 0, away: 2 }, r)?.code).toBe('big_lead');
    expect(selectionLock('1x2', '1', 9, { home: 0, away: 2 }, r)).toBeNull();
  });
  it('a one-goal lead does not lock; 0 turns the rule off', () => {
    expect(selectionLock('1x2', '1', 1.6, { home: 2, away: 1 }, r)).toBeNull();
    expect(selectionLock('1x2', '1', 1.3, { home: 4, away: 0 }, { ...r, liveBigLeadGoals: 0 })).toBeNull();
  });
  it('prices below the floor lock (1.00 turns it off)', () => {
    expect(selectionLock('over_under_2_5', 'Over', 1.12, { home: 1, away: 1 }, r)?.code).toBe('low_odds');
    expect(selectionLock('over_under_2_5', 'Over', 1.15, { home: 1, away: 1 }, r)).toBeNull();
    expect(selectionLock('over_under_2_5', 'Over', 1.05, { home: 1, away: 1 }, { ...r, liveMinOddsMilli: 1000 })).toBeNull();
  });
  it('a red card locks the whole match for the set time', () => {
    const rc = { ...rules, liveRedCardLockSeconds: 60 };
    expect(liveLock(live({ redCardAt: new Date(now.getTime() - 30_000) }), rc, now)?.code).toBe('red_card');
    expect(liveLock(live({ redCardAt: new Date(now.getTime() - 61_000) }), rc, now)).toBeNull();
  });
});

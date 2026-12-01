import { describe, expect, it } from 'vitest';
import { liveLock, type LiveState } from './live';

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

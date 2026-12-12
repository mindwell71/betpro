import { describe, expect, it } from 'vitest';
import { agentLevelIndex, agentLevelsProblem, DEFAULT_AGENT_LEVELS, STANDARD_PLAN } from './commission';

describe('agent commission levels by sign-ups', () => {
  const levels = DEFAULT_AGENT_LEVELS.levels;
  it('unlocks the highest level whose sign-ups are reached', () => {
    expect(agentLevelIndex(levels, 0)).toBe(0);
    expect(agentLevelIndex(levels, 19)).toBe(0);
    expect(agentLevelIndex(levels, 20)).toBe(1);
    expect(agentLevelIndex(levels, 49)).toBe(1);
    expect(agentLevelIndex(levels, 500)).toBe(2);
  });
  it('checks staff levels', () => {
    expect(agentLevelsProblem(levels)).toBeNull();
    expect(agentLevelsProblem([])).toMatch(/at least one/);
    expect(agentLevelsProblem([{ minSignups: 5, ...STANDARD_PLAN }])).toMatch(/start at 0/);
    expect(agentLevelsProblem([levels[0]!, { ...levels[1]!, minSignups: 0 }])).toMatch(/Level 2 must need more/);
    expect(agentLevelsProblem([{ ...levels[0]!, ticketStakeRateBp: 10_001 }])).toMatch(/over 100%/);
  });
});

import { describe, expect, it } from 'vitest';
import { PITCH, PitchSim } from './pitch-sim';

const inNet = (s: PitchSim) => (s.ball.x <= 0 || s.ball.x >= PITCH.w) && Math.abs(s.ball.y - 34) <= PITCH.goalHalf + 0.5;

/** Runs the animation for `seconds` at 30 frames a second; counts goals it shows. */
function run(s: PitchSim, seconds: number) {
  let goals = 0;
  let saves = 0;
  let wide = 0;
  for (let t = 0; t < seconds * 30; t++) {
    s.step(1 / 30);
    for (const n of s.notes.splice(0)) {
      if (n.kind === 'goal') goals++;
      if (n.kind === 'save') saves++;
      if (n.kind === 'wide') wide++;
    }
    if (t % 30 === 0) for (const p of s.players) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(PITCH.w);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(PITCH.h);
    }
  }
  return { goals, saves, wide };
}

describe('the animated match', () => {
  it('never shows a goal on its own, however long it runs (shots are saved or go wide)', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const s = new PitchSim(seed);
      s.kickoff(0);
      const r = run(s, 180);
      expect(r.goals).toBe(0);
      expect(r.saves + r.wide).toBeGreaterThan(0); // there is action
    }
  }, 30_000);

  it('plays out exactly the goals the server reports, for the right side, then kicks off again', () => {
    const s = new PitchSim(9);
    s.kickoff(0);
    run(s, 5);
    s.queueGoal(1);
    let scored: number[] = [];
    let sawNet = false;
    for (let t = 0; t < 30 * 15; t++) {
      s.step(1 / 30);
      if (inNet(s)) sawNet = true;
      scored = [...scored, ...s.notes.splice(0).filter((n) => n.kind === 'goal').map((n) => n.team)];
    }
    expect(scored).toEqual([1]);
    expect(sawNet).toBe(true);
    expect(s.phase).toBe('play'); // kicked off again
    // Two more in quick succession: both are shown, in order.
    s.queueGoal(0);
    s.queueGoal(0);
    scored = [];
    for (let t = 0; t < 30 * 30; t++) {
      s.step(1 / 30);
      scored = [...scored, ...s.notes.splice(0).filter((n) => n.kind === 'goal').map((n) => n.team)];
    }
    expect(scored).toEqual([0, 0]);
  });

  it('teams change ends for the second half', () => {
    const s = new PitchSim(4);
    expect(s.dir(0)).toBe(1);
    s.startSecondHalf();
    expect(s.dir(0)).toBe(-1);
    expect(s.dir(1)).toBe(1);
  });
});

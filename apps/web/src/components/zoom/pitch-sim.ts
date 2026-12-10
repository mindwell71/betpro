/**
 * The animated match on the "Watch" screen: 22 players and a ball on a 105 × 68 pitch.
 *
 * Only the server decides what happens in a match. Goals (and cards) are played out here when the
 * server reports them, at their minute; everything in between (runs, passes, tackles, shots that
 * are saved or go wide) is decoration and can never put the ball in the net on its own.
 */

export const PITCH = { w: 105, h: 68, goalHalf: 3.66 };

export interface SimPlayer {
  x: number;
  y: number;
  /** Formation spot (for the home side attacking to the right). */
  fx: number;
  fy: number;
  team: 0 | 1;
  num: number;
  gk: boolean;
}

export type SimPhase = 'prematch' | 'play' | 'goal' | 'kickoff' | 'halftime' | 'fulltime';

export interface SimNote {
  kind: 'save' | 'wide' | 'goal';
  team: 0 | 1;
}

// 4-4-2, home side attacking to the right (x = 0 is the home goal line).
const FORMATION: [number, number, number][] = [
  [4, 34, 1],
  [22, 10, 2], [20, 26, 5], [20, 42, 6], [22, 58, 3],
  [38, 12, 7], [36, 28, 8], [36, 40, 4], [38, 56, 11],
  [48, 26, 9], [48, 42, 10],
];

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

export class PitchSim {
  players: SimPlayer[] = [];
  ball = { x: 52.5, y: 34, z: 0 };
  /** Index of the player with the ball, or -1 while it travels. */
  owner = -1;
  phase: SimPhase = 'prematch';
  secondHalf = false;
  notes: SimNote[] = [];
  /** Who celebrates after a goal. */
  scorer = -1;

  private flight: { tx: number; ty: number; speed: number; receiver: number; kind: 'pass' | 'shot' | 'goal' | 'save' | 'wide'; team: 0 | 1 } | null = null;
  private decideIn = 1;
  private phaseTime = 0;
  private goalQueue: (0 | 1)[] = [];
  private scripted: { team: 0 | 1; step: 'pass' | 'run' } | null = null;
  private kickoffTeam: 0 | 1 = 0;
  private rand: () => number;

  constructor(seed = 1) {
    let s = seed >>> 0 || 1;
    this.rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
    for (const team of [0, 1] as const) {
      for (const [fx, fy, num] of FORMATION) this.players.push({ x: 0, y: 0, fx, fy, team, num, gk: num === 1 });
    }
    this.lineUp();
  }

  /** Which way a team attacks: +1 to the right, -1 to the left (ends switch at half time). */
  dir(team: 0 | 1) {
    const d = team === 0 ? 1 : -1;
    return this.secondHalf ? -d : d;
  }

  /** The spot of a formation position on the pitch, for the current half. */
  private spot(p: SimPlayer) {
    const right = this.dir(p.team) === 1;
    return { x: right ? p.fx : PITCH.w - p.fx, y: right ? p.fy : PITCH.h - p.fy };
  }

  private lineUp() {
    for (const p of this.players) {
      const s = this.spot(p);
      // Kick-off: everyone in their own half.
      const half = this.dir(p.team) === 1 ? Math.min(s.x, 50) : Math.max(s.x, 55);
      p.x = half;
      p.y = s.y;
    }
    this.ball = { x: 52.5, y: 34, z: 0 };
  }

  /** Restart from the centre spot: `team` kicks off. */
  kickoff(team: 0 | 1) {
    this.lineUp();
    this.kickoffTeam = team;
    this.phase = 'kickoff';
    this.phaseTime = 0;
    this.flight = null;
    this.owner = -1;
    this.scorer = -1;
  }

  /** The server reported a goal for `team`: it will be played out next. */
  queueGoal(team: 0 | 1) {
    this.goalQueue.push(team);
  }

  setHalfTime() {
    if (this.phase === 'halftime') return;
    this.phase = 'halftime';
    this.flight = null;
    this.owner = -1;
  }

  startSecondHalf() {
    this.secondHalf = true;
    this.goalQueue.length = 0;
    this.kickoff(1);
  }

  setFullTime() {
    this.phase = 'fulltime';
    this.flight = null;
    this.owner = -1;
  }

  private teammates(team: 0 | 1) {
    return this.players.map((p, i) => ({ p, i })).filter((x) => x.p.team === team);
  }

  private nearest(team: 0 | 1, x: number, y: number, skipGk = true) {
    let best = -1;
    let d = Infinity;
    this.players.forEach((p, i) => {
      if (p.team !== team || (skipGk && p.gk)) return;
      const dd = dist(p.x, p.y, x, y);
      if (dd < d) {
        d = dd;
        best = i;
      }
    });
    return best;
  }

  private goalX(team: 0 | 1) {
    return this.dir(team) === 1 ? PITCH.w : 0;
  }

  private kick(from: number, tx: number, ty: number, kind: 'pass' | 'shot' | 'goal' | 'save' | 'wide', receiver = -1, speed = 20) {
    const p = this.players[from]!;
    this.owner = -1;
    this.flight = { tx, ty, speed, receiver, kind, team: p.team };
  }

  /** The player on the ball chooses: run on, pass, or shoot (never into the net unless scripted). */
  private decide() {
    const p = this.players[this.owner]!;
    const d = this.dir(p.team);
    const gx = this.goalX(p.team);
    const toGoal = Math.abs(gx - p.x);
    if (toGoal < 28 && this.rand() < 0.5) {
      // A shot: saved by the keeper or just wide.
      const saved = this.rand() < 0.55;
      const keeper = this.players.findIndex((q) => q.gk && q.team !== p.team);
      if (saved) this.kick(this.owner, gx - d * 1.2, 34 + (this.rand() - 0.5) * 5, 'save', keeper, 26);
      else this.kick(this.owner, gx + d * 2, 34 + (this.rand() < 0.5 ? -1 : 1) * (PITCH.goalHalf + 1.5 + this.rand() * 4), 'wide', -1, 26);
      return;
    }
    // Pass: prefer a teammate further forward.
    const options = this.teammates(p.team).filter((x) => x.i !== this.owner && !x.p.gk);
    options.sort((a, b) => (b.p.x - a.p.x) * d - (this.rand() - 0.5) * 30);
    const pick = options[Math.floor(this.rand() * Math.min(4, options.length))];
    if (!pick) return;
    // Sometimes an opponent reads it.
    const intercept = this.rand() < 0.18 ? this.nearest(p.team === 0 ? 1 : 0, (p.x + pick.p.x) / 2, (p.y + pick.p.y) / 2) : -1;
    const target = intercept >= 0 ? this.players[intercept]! : pick.p;
    this.kick(this.owner, target.x + d * 2, target.y, 'pass', intercept >= 0 ? intercept : pick.i, 18);
  }

  /** Moves everything on by `dt` seconds of real time. */
  step(dt: number) {
    dt = Math.min(dt, 0.1);
    this.phaseTime += dt;
    const ballSide = this.ball;
    // The side with the ball pushes up; the other side drops back.
    const attacking: 0 | 1 | -1 = this.owner >= 0 ? this.players[this.owner]!.team : this.flight ? this.flight.team : -1;
    // Players: keep the team's shape, shifted towards the ball; the nearest of each side chases it.
    const chasers = new Set<number>();
    if (this.phase === 'play' && this.owner === -1) {
      chasers.add(this.nearest(0, ballSide.x, ballSide.y));
      chasers.add(this.nearest(1, ballSide.x, ballSide.y));
    } else if (this.phase === 'play' && this.owner >= 0) {
      const other = this.players[this.owner]!.team === 0 ? 1 : 0;
      chasers.add(this.nearest(other, ballSide.x, ballSide.y));
    }
    this.players.forEach((p, i) => {
      let tx: number;
      let ty: number;
      const s = this.spot(p);
      if (this.phase === 'halftime' || this.phase === 'fulltime' || this.phase === 'prematch') {
        tx = s.x;
        ty = s.y;
      } else if (this.phase === 'goal') {
        if (i === this.scorer) {
          tx = this.goalX(p.team) - this.dir(p.team) * 4;
          ty = p.y < 34 ? 2 : 66;
        } else {
          tx = p.x;
          ty = p.y;
        }
      } else if (this.phase === 'kickoff') {
        tx = p.x;
        ty = p.y;
      } else if (i === this.owner) {
        const d = this.dir(p.team);
        tx = p.x + d * 6;
        ty = p.y + (34 - p.y) * 0.15 + Math.sin(this.phaseTime * 1.7 + i) * 3;
      } else if (chasers.has(i)) {
        tx = ballSide.x;
        ty = ballSide.y;
      } else {
        const push = attacking === -1 || p.gk ? 0 : attacking === p.team ? 16 : -8;
        const shiftX = p.gk ? 0 : (ballSide.x - 52.5) * 0.45 + this.dir(p.team) * push;
        const shiftY = p.gk ? (ballSide.y - 34) * 0.15 : (ballSide.y - 34) * 0.25;
        tx = s.x + shiftX;
        ty = s.y + shiftY;
      }
      const speed = i === this.owner ? 6 : this.phase === 'goal' && i === this.scorer ? 8 : 7.5;
      const dx = tx - p.x;
      const dy = ty - p.y;
      const len = Math.hypot(dx, dy);
      if (len > 0.05) {
        const m = Math.min(len, speed * dt);
        p.x += (dx / len) * m;
        p.y += (dy / len) * m;
      }
      p.x = Math.max(0.5, Math.min(PITCH.w - 0.5, p.x));
      p.y = Math.max(0.5, Math.min(PITCH.h - 0.5, p.y));
    });

    if (this.phase === 'kickoff' && this.phaseTime > 1.2) {
      // The striker of the kick-off team plays it back.
      const taker = this.nearest(this.kickoffTeam, 52.5, 34);
      this.owner = taker;
      this.players[taker]!.x = 52.5;
      this.players[taker]!.y = 34;
      this.phase = 'play';
      this.decideIn = 0.6;
    }
    if (this.phase === 'goal' && this.phaseTime > 3.5) {
      const conceding = this.scorer >= 0 ? (this.players[this.scorer]!.team === 0 ? 1 : 0) : 0;
      this.kickoff(conceding);
    }
    if (this.phase !== 'play') {
      if (this.owner >= 0) Object.assign(this.ball, { x: this.players[this.owner]!.x, y: this.players[this.owner]!.y });
      return;
    }

    // A goal the server reported: the scoring side attacks and scores.
    if (!this.scripted && this.goalQueue.length && !this.flight) {
      const team = this.goalQueue.shift()!;
      const forwards = this.teammates(team).filter((x) => !x.p.gk);
      forwards.sort((a, b) => (b.p.x - a.p.x) * this.dir(team));
      const striker = forwards[0]!;
      // Make sure the striker is close enough to finish.
      const gx = this.goalX(team);
      if (Math.abs(gx - striker.p.x) > 22) striker.p.x = gx - this.dir(team) * (16 + this.rand() * 4);
      this.scripted = { team, step: 'pass' };
      const from = this.owner >= 0 ? this.owner : this.nearest(team, this.ball.x, this.ball.y);
      if (from === striker.i) {
        this.scripted.step = 'run';
        this.owner = striker.i;
        this.decideIn = 0.5;
      } else {
        this.owner = -1;
        this.flight = { tx: striker.p.x, ty: striker.p.y, speed: 30, receiver: striker.i, kind: 'pass', team };
      }
    }

    if (this.flight) {
      const f = this.flight;
      const target = f.receiver >= 0 && f.kind === 'pass' ? this.players[f.receiver]! : null;
      const tx = target ? target.x : f.tx;
      const ty = target ? target.y : f.ty;
      const dx = tx - this.ball.x;
      const dy = ty - this.ball.y;
      const len = Math.hypot(dx, dy);
      const m = f.speed * dt;
      this.ball.z = Math.min(1.5, len / 12);
      if (len <= m) {
        this.ball.x = tx;
        this.ball.y = ty;
        this.ball.z = 0;
        this.flight = null;
        if (f.kind === 'goal') {
          this.phase = 'goal';
          this.phaseTime = 0;
          this.notes.push({ kind: 'goal', team: f.team });
          return;
        }
        if (f.kind === 'save') this.notes.push({ kind: 'save', team: f.team });
        if (f.kind === 'wide') {
          this.notes.push({ kind: 'wide', team: f.team });
          // Goal kick to the other side's keeper.
          f.receiver = this.players.findIndex((q) => q.gk && q.team !== f.team);
        }
        if (f.receiver >= 0) {
          this.owner = f.receiver;
          this.decideIn = this.players[f.receiver]!.gk ? 1.4 : 0.6 + this.rand() * 1.4;
          if (this.scripted && this.players[f.receiver]!.team === this.scripted.team) {
            this.scripted.step = 'run';
            this.decideIn = 0.6;
          }
        }
      } else {
        this.ball.x += (dx / len) * m;
        this.ball.y += (dy / len) * m;
      }
      return;
    }

    if (this.owner >= 0) {
      const p = this.players[this.owner]!;
      this.ball.x = p.x + this.dir(p.team) * 0.8;
      this.ball.y = p.y;
      this.ball.z = 0;
      this.decideIn -= dt;
      if (this.scripted && p.team === this.scripted.team && this.scripted.step === 'run') {
        if (this.decideIn <= 0) {
          // The finish: into the net.
          const gx = this.goalX(p.team);
          this.scorer = this.owner;
          this.kick(this.owner, gx + this.dir(p.team) * 1.2, 34 + (this.rand() - 0.5) * PITCH.goalHalf * 1.4, 'goal', -1, 28);
          this.scripted = null;
        }
        return;
      }
      // A tackle.
      const other = p.team === 0 ? 1 : 0;
      const def = this.nearest(other, p.x, p.y);
      if (!this.scripted && def >= 0 && dist(this.players[def]!.x, this.players[def]!.y, p.x, p.y) < 1.4 && this.rand() < dt * 0.6) {
        this.owner = def;
        this.decideIn = 0.8;
        return;
      }
      if (this.decideIn <= 0) {
        if (this.players[this.owner]!.gk) {
          // Keeper: a long ball up the pitch.
          const target = this.nearest(p.team, 52.5 + this.dir(p.team) * 10, 34);
          this.kick(this.owner, this.players[target]!.x, this.players[target]!.y, 'pass', target, 24);
        } else {
          this.decide();
        }
      }
    } else {
      // Loose ball: whoever gets there first.
      for (const [i, p] of this.players.entries()) {
        if (dist(p.x, p.y, this.ball.x, this.ball.y) < 1.2) {
          this.owner = i;
          this.decideIn = 0.7;
          break;
        }
      }
    }
  }
}

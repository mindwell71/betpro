import { PITCH, type PitchSim } from './pitch-sim';

/**
 * The "TV view": the match as a broadcast camera in the main stand sees it. The camera pans to
 * follow the ball; the pitch is drawn in perspective with the far stand, advertising boards and
 * goals; players are drawn as running people (legs and arms swinging as they move).
 */

export interface TvKits {
  home: string;
  away: string;
  homeKeeper: string;
  awayKeeper: string;
  /** Shirt numbers in a colour that reads on the shirt. */
  homeText: string;
  awayText: string;
}

export interface TvOverlay {
  homeShort: string;
  awayShort: string;
  score: string;
  clock: string;
}

interface Cam {
  W: number;
  H: number;
  f: number;
  h: number;
  horizon: number;
  camX: number;
}

const NEAR = 60; // camera's distance from the near touchline (m): far back and zoomed in, like TV
const SKINS = ['#8d5524', '#c68642', '#e0ac69', '#f1c27d', '#ffdbac', '#5c3a1e', '#a0693c'];
const HAIR = ['#1b1b1b', '#2b1a10', '#4a2f1b', '#0f0f0f', '#6b4423', '#d6b26a'];

/** State the renderer keeps between frames: camera position and each player's running stride. */
export class TvCamera {
  camX = 52.5;
  private last = new Map<number, { x: number; y: number }>();
  private stride = new Map<number, number>();
  private crowd: { canvas: HTMLCanvasElement | OffscreenCanvas; w: number; h: number } | null = null;

  /** World → screen. y = 0 is the far touchline, y = 68 the near one (closest to the camera). */
  private project(c: Cam, x: number, y: number, z = 0) {
    const depth = NEAR + (PITCH.h - y);
    const s = c.f / depth;
    return { x: c.W / 2 + (x - c.camX) * s, y: c.horizon + (c.h - z) * s, s };
  }

  draw(canvas: HTMLCanvasElement, sim: PitchSim, kits: TvKits, overlay: TvOverlay, dt: number) {
    const ratio = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth || 600;
    const cssH = Math.round(cssW * 0.5625); // 16:9 like a TV picture
    if (canvas.width !== Math.round(cssW * ratio) || canvas.height !== Math.round(cssH * ratio)) {
      canvas.width = Math.round(cssW * ratio);
      canvas.height = Math.round(cssH * ratio);
      canvas.style.height = `${cssH}px`;
      this.crowd = null;
    }
    const g = canvas.getContext('2d');
    if (!g) return;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const W = cssW;
    const H = cssH;
    // Camera: about 34 m of the near touchline in view; the far touchline near the top of the picture.
    const f = (W * NEAR) / 34;
    const nearY = H * 1.02;
    const farY = H * 0.2;
    const h = (nearY - farY) / (f * (1 / NEAR - 1 / (NEAR + PITCH.h)));
    const horizon = nearY - (h * f) / NEAR;
    // Follow the ball smoothly; never show beyond the corner flags too much.
    const target = Math.max(14, Math.min(PITCH.w - 14, sim.ball.x));
    this.camX += (target - this.camX) * Math.min(1, dt * 1.8);
    const cam: Cam = { W, H, f, h, horizon, camX: this.camX };

    this.drawStand(g, cam);
    this.drawPitch(g, cam);
    this.drawGoal(g, cam, 0, false);
    this.drawGoal(g, cam, PITCH.w, false);
    this.drawPeople(g, cam, sim, kits, dt);
    this.drawBall(g, cam, sim);
    this.drawGoal(g, cam, 0, true);
    this.drawGoal(g, cam, PITCH.w, true);
    this.drawBug(g, overlay);
  }

  /** The far stand full of fans, and the advertising boards. */
  private drawStand(g: CanvasRenderingContext2D, c: Cam) {
    const far = this.project(c, 0, 0);
    const top = 0;
    const bottom = far.y - 6;
    if (!this.crowd || this.crowd.w !== Math.round(c.W) || this.crowd.h !== Math.round(bottom)) {
      const w = Math.round(c.W);
      const hh = Math.max(1, Math.round(bottom));
      const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, hh) : Object.assign(document.createElement('canvas'), { width: w, height: hh });
      const cg = cv.getContext('2d') as CanvasRenderingContext2D | null;
      if (cg) {
        const grad = cg.createLinearGradient(0, 0, 0, hh);
        grad.addColorStop(0, '#0b1020');
        grad.addColorStop(1, '#1e293b');
        cg.fillStyle = grad;
        cg.fillRect(0, 0, w, hh);
        // Rows of fans: little heads in shirt colours.
        let seed = 7;
        const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
        const colours = ['#e11d48', '#2563eb', '#f8fafc', '#facc15', '#16a34a', '#f97316', '#a855f7', '#0ea5e9'];
        for (let row = 0; row < hh; row += 5) {
          for (let x = (row / 5) % 2 ? 2 : 0; x < w; x += 4) {
            if (rnd() < 0.12) continue;
            cg.fillStyle = colours[Math.floor(rnd() * colours.length)]!;
            cg.fillRect(x, row + 2, 3, 3);
            cg.fillStyle = SKINS[Math.floor(rnd() * SKINS.length)]!;
            cg.fillRect(x + 0.5, row, 2, 2);
          }
        }
        // Floodlight glow.
        const glow = cg.createRadialGradient(w / 2, 0, 0, w / 2, 0, w * 0.6);
        glow.addColorStop(0, 'rgba(255,255,255,0.18)');
        glow.addColorStop(1, 'rgba(255,255,255,0)');
        cg.fillStyle = glow;
        cg.fillRect(0, 0, w, hh);
      }
      this.crowd = { canvas: cv, w, h: hh };
    }
    // The stand moves with the camera (a little slower, as it is further away).
    const shift = ((c.camX - 52.5) * 3) % c.W;
    g.drawImage(this.crowd.canvas as CanvasImageSource, -shift - c.W, top);
    g.drawImage(this.crowd.canvas as CanvasImageSource, -shift, top);
    g.drawImage(this.crowd.canvas as CanvasImageSource, -shift + c.W, top);
    // Advertising boards behind the far touchline.
    const boards = ['BETPROSTAR', 'ZOOM FOOTBALL', 'BET RESPONSIBLY 18+', 'BETPROSTAR.COM', 'VIRTUAL SOCCER'];
    for (let i = -2; i < 12; i++) {
      const x0 = i * 12;
      const a = this.project(c, x0, -3);
      const b = this.project(c, x0 + 12, -3);
      const hBoard = 1 * a.s;
      g.fillStyle = i % 2 ? '#1d4ed8' : '#15803d';
      g.fillRect(a.x, a.y - hBoard, b.x - a.x, hBoard);
      g.fillStyle = '#fff';
      g.font = `bold ${Math.max(6, hBoard * 0.62)}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(boards[((i % boards.length) + boards.length) % boards.length]!, (a.x + b.x) / 2, a.y - hBoard / 2);
    }
  }

  private poly(g: CanvasRenderingContext2D, c: Cam, pts: [number, number][], close = true) {
    g.beginPath();
    pts.forEach(([x, y], i) => {
      const p = this.project(c, x, y);
      if (i === 0) g.moveTo(p.x, p.y);
      else g.lineTo(p.x, p.y);
    });
    if (close) g.closePath();
  }

  private drawPitch(g: CanvasRenderingContext2D, c: Cam) {
    // Grass beyond the lines, then mowing stripes.
    g.fillStyle = '#1a6b32';
    this.poly(g, c, [[-12, -4], [PITCH.w + 12, -4], [PITCH.w + 12, PITCH.h + 6], [-12, PITCH.h + 6]]);
    g.fill();
    const n = 14;
    for (let i = 0; i < n; i++) {
      g.fillStyle = i % 2 ? '#238443' : '#1e7a3c';
      this.poly(g, c, [[(PITCH.w / n) * i, 0], [(PITCH.w / n) * (i + 1), 0], [(PITCH.w / n) * (i + 1), PITCH.h], [(PITCH.w / n) * i, PITCH.h]]);
      g.fill();
    }
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = Math.max(1, c.f / 900);
    this.poly(g, c, [[0, 0], [PITCH.w, 0], [PITCH.w, PITCH.h], [0, PITCH.h]]);
    g.stroke();
    this.poly(g, c, [[PITCH.w / 2, 0], [PITCH.w / 2, PITCH.h]], false);
    g.stroke();
    const circle = (cx: number, cy: number, r: number, from = 0, to = Math.PI * 2) => {
      const pts: [number, number][] = [];
      for (let a = from; a <= to + 1e-9; a += (to - from) / 40) pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      this.poly(g, c, pts, false);
      g.stroke();
    };
    circle(PITCH.w / 2, 34, 9.15);
    for (const side of [0, 1]) {
      const x = side ? PITCH.w : 0;
      const d = side ? -1 : 1;
      this.poly(g, c, [[x, 34 - 20.16], [x + d * 16.5, 34 - 20.16], [x + d * 16.5, 34 + 20.16], [x, 34 + 20.16]], false);
      g.stroke();
      this.poly(g, c, [[x, 34 - 9.16], [x + d * 5.5, 34 - 9.16], [x + d * 5.5, 34 + 9.16], [x, 34 + 9.16]], false);
      g.stroke();
      circle(x + d * 11, 34, 9.15, side ? Math.PI - 0.93 : -0.93, side ? Math.PI + 0.93 : 0.93);
      const spot = this.project(c, x + d * 11, 34);
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(spot.x, spot.y, Math.max(1, spot.s * 0.2), 0, Math.PI * 2);
      g.fill();
    }
  }

  /** A goal: posts and crossbar (2.44 m), with a net behind. `front` draws only the front frame. */
  private drawGoal(g: CanvasRenderingContext2D, c: Cam, x: number, front: boolean) {
    const back = x === 0 ? -2 : PITCH.w + 2;
    const yA = 34 - PITCH.goalHalf;
    const yB = 34 + PITCH.goalHalf;
    const P = (px: number, py: number, z: number) => this.project(c, px, py, z);
    if (!front) {
      // Net: back and roof, lightly shaded.
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 0.7;
      const q = [P(back, yA, 0), P(back, yB, 0), P(back, yB, 2), P(back, yA, 2)];
      g.beginPath();
      q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
      g.fill();
      g.stroke();
      for (let k = 1; k < 8; k++) {
        const yy = yA + ((yB - yA) * k) / 8;
        const a = P(back, yy, 0);
        const b = P(back, yy, 2);
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke();
      }
      return;
    }
    g.strokeStyle = '#fff';
    g.lineWidth = Math.max(1.5, this.project(c, x, 34).s * 0.12);
    const l0 = P(x, yA, 0);
    const l1 = P(x, yA, 2.44);
    const r0 = P(x, yB, 0);
    const r1 = P(x, yB, 2.44);
    g.beginPath();
    g.moveTo(l0.x, l0.y);
    g.lineTo(l1.x, l1.y);
    g.lineTo(r1.x, r1.y);
    g.lineTo(r0.x, r0.y);
    g.stroke();
  }

  /** Players (and the referee) as people, far ones first. */
  private drawPeople(g: CanvasRenderingContext2D, c: Cam, sim: PitchSim, kits: TvKits, dt: number) {
    const order = sim.players.map((p, i) => ({ p, i })).sort((a, b) => a.p.y - b.p.y);
    for (const { p, i } of order) {
      const prev = this.last.get(i) ?? { x: p.x, y: p.y };
      const moved = Math.hypot(p.x - prev.x, p.y - prev.y);
      this.last.set(i, { x: p.x, y: p.y });
      const stride = (this.stride.get(i) ?? i) + moved * 2.2;
      this.stride.set(i, stride);
      const running = moved / Math.max(dt, 0.001) > 0.8;
      const celebrating = sim.phase === 'goal' && sim.scorer === i;
      const kit = p.gk ? (p.team === 0 ? kits.homeKeeper : kits.awayKeeper) : p.team === 0 ? kits.home : kits.away;
      const numColour = p.gk ? '#111' : p.team === 0 ? kits.homeText : kits.awayText;
      // Facing: towards where they are going (or their attacking direction when still).
      const facing = moved > 0.01 ? Math.sign(p.x - prev.x) || 1 : sim.dir(p.team);
      this.person(g, c, p.x, p.y, kit, numColour, p.num, SKINS[i % SKINS.length]!, HAIR[(i * 3) % HAIR.length]!, running ? stride : 0, facing, celebrating);
    }
  }

  private person(g: CanvasRenderingContext2D, c: Cam, x: number, y: number, kit: string, numColour: string, num: number, skin: string, hair: string, stride: number, facing: number, celebrate: boolean) {
    const foot = this.project(c, x, y);
    const m = foot.s; // pixels per metre here
    const height = 1.8 * m;
    // Shadow.
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(foot.x + 0.25 * m, foot.y, 0.45 * m, 0.14 * m, 0, 0, Math.PI * 2);
    g.fill();
    const swing = Math.sin(stride) * 0.45;
    const hipY = foot.y - height * 0.48;
    const shoulderY = foot.y - height * 0.8;
    const lw = Math.max(1.2, 0.16 * m);
    g.lineCap = 'round';
    // Legs (socks in kit colour at the bottom).
    for (const side of [-1, 1]) {
      const a = swing * side;
      const kx = foot.x + Math.sin(a) * height * 0.22 * 0.5;
      const ky = hipY + height * 0.22;
      const fx = foot.x + Math.sin(a) * height * 0.22;
      g.strokeStyle = skin;
      g.lineWidth = lw;
      g.beginPath();
      g.moveTo(foot.x + side * 0.08 * m, hipY);
      g.lineTo(kx, ky);
      g.stroke();
      g.strokeStyle = kit;
      g.beginPath();
      g.moveTo(kx, ky);
      g.lineTo(fx, foot.y - 0.05 * m);
      g.stroke();
      g.fillStyle = '#111';
      g.beginPath();
      g.ellipse(fx + facing * 0.06 * m, foot.y - 0.03 * m, 0.13 * m, 0.06 * m, 0, 0, Math.PI * 2);
      g.fill();
    }
    // Shorts.
    g.fillStyle = '#111827';
    g.fillRect(foot.x - 0.22 * m, hipY - 0.12 * m, 0.44 * m, 0.24 * m);
    // Arms (behind the body when swinging back; raised when celebrating).
    for (const side of [-1, 1]) {
      const a = celebrate ? -2.6 * side : -swing * side;
      g.strokeStyle = skin;
      g.lineWidth = Math.max(1, 0.12 * m);
      g.beginPath();
      g.moveTo(foot.x + side * 0.2 * m, shoulderY + 0.04 * m);
      g.lineTo(foot.x + side * 0.2 * m + Math.sin(a) * 0.55 * m * (celebrate ? 0.5 : 1), shoulderY + Math.cos(a) * 0.55 * m);
      g.stroke();
    }
    // Shirt.
    g.fillStyle = kit;
    const torsoTop = shoulderY - 0.02 * m;
    g.beginPath();
    g.moveTo(foot.x - 0.24 * m, torsoTop);
    g.lineTo(foot.x + 0.24 * m, torsoTop);
    g.lineTo(foot.x + 0.21 * m, hipY - 0.08 * m);
    g.lineTo(foot.x - 0.21 * m, hipY - 0.08 * m);
    g.closePath();
    g.fill();
    if (m > 7) {
      g.fillStyle = numColour;
      g.font = `bold ${0.3 * m}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(num), foot.x, (torsoTop + hipY) / 2);
    }
    // Head and hair.
    const headY = torsoTop - 0.16 * m;
    g.fillStyle = skin;
    g.beginPath();
    g.arc(foot.x, headY, 0.14 * m, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = hair;
    g.beginPath();
    g.arc(foot.x, headY - 0.03 * m, 0.14 * m, Math.PI, Math.PI * 2);
    g.fill();
  }

  private drawBall(g: CanvasRenderingContext2D, c: Cam, sim: PitchSim) {
    const b = sim.ball;
    const ground = this.project(c, b.x, b.y);
    const air = this.project(c, b.x, b.y, 0.11 + b.z * 1.6);
    const r = Math.max(2, 0.22 * ground.s);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.ellipse(ground.x, ground.y, r * 1.1, r * 0.4, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(air.x, air.y, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#111';
    g.beginPath();
    g.arc(air.x - r * 0.2, air.y - r * 0.15, r * 0.35, 0, Math.PI * 2);
    g.fill();
  }

  /** The TV score bug, top left. */
  private drawBug(g: CanvasRenderingContext2D, o: TvOverlay) {
    const fs = 13;
    g.font = `bold ${fs}px system-ui, sans-serif`;
    const text = `${o.homeShort}  ${o.score}  ${o.awayShort}`;
    const w = g.measureText(text).width + 24;
    g.fillStyle = 'rgba(15,23,42,0.88)';
    g.fillRect(10, 10, w, 24);
    g.fillStyle = '#dc2626';
    g.fillRect(10 + w, 10, 46, 24);
    g.fillStyle = '#fff';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(text, 22, 22);
    g.textAlign = 'center';
    g.fillText(o.clock, 10 + w + 23, 22);
  }
}

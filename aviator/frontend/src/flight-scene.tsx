import { useEffect, useRef, useState } from 'react';
import { fmtX, multiplierAt, type Round } from './game';

const RED = '#e50539';

/** A red propeller plane, nose right, drawn around (0, 0); `spin` turns the prop. */
function drawPlane(ctx: CanvasRenderingContext2D, scale: number, spin: number) {
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = RED;
  // fuselage
  ctx.beginPath();
  ctx.moveTo(30, -3);
  ctx.quadraticCurveTo(32, 0, 30, 4);
  ctx.lineTo(-18, 6);
  ctx.quadraticCurveTo(-30, 4, -34, -2);
  ctx.lineTo(-30, -6);
  ctx.lineTo(4, -8);
  ctx.quadraticCurveTo(24, -8, 30, -3);
  ctx.fill();
  // tail fin and stabiliser
  ctx.beginPath();
  ctx.moveTo(-26, -5); ctx.lineTo(-36, -20); ctx.lineTo(-30, -20); ctx.lineTo(-16, -6); ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-24, 2); ctx.lineTo(-38, 6); ctx.lineTo(-34, 9); ctx.lineTo(-20, 5); ctx.closePath(); ctx.fill();
  // main wing (slight perspective)
  ctx.fillStyle = '#b8032d';
  ctx.beginPath();
  ctx.moveTo(10, 0); ctx.lineTo(-8, 22); ctx.lineTo(-16, 22); ctx.lineTo(-6, 0); ctx.closePath(); ctx.fill();
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.moveTo(10, -4); ctx.lineTo(-2, -14); ctx.lineTo(-9, -14); ctx.lineTo(-4, -4); ctx.closePath(); ctx.fill();
  // cockpit window
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.moveTo(8, -8); ctx.quadraticCurveTo(14, -15, 20, -8); ctx.closePath(); ctx.fill();
  // nose cap + spinning propeller
  ctx.fillStyle = '#ff2b5e';
  ctx.beginPath(); ctx.arc(31, 0.5, 3.2, 0, Math.PI * 2); ctx.fill();
  const blade = Math.abs(Math.cos(spin)) * 16 + 2;
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath(); ctx.ellipse(34, 0.5, 2, blade, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/** The plane artwork (see assets/README.md); without the file drawPlane is used. */
const PLANE_SRC = Object.values(import.meta.glob<string>('./assets/plane.png', { eager: true, query: '?url', import: 'default' }))[0];
// Where the plane's tail sits in the image, as a fraction of its size — the
// curve's tip is drawn there so the plane looks like it's pulling the line.
const TAIL = { x: 0.1, y: 0.78 };
// The artwork is drawn climbing ~15°; turn it most of the way level so the
// plane flies almost horizontally, nose just a touch up, as in the original game.
const LEVEL = 0.2;

function drawPlaneImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement, tipX: number, tipY: number, width: number, tilt: number) {
  const height = width * (img.naturalHeight / img.naturalWidth);
  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.rotate(tilt);
  ctx.drawImage(img, -width * TAIL.x, -height * TAIL.y, width, height);
  ctx.restore();
}

/**
 * The waiting screen between rounds: drifting stars, a radar sweep, pulse rings every second and a
 * countdown ring that drains as betting time runs out (red to orange, glowing).
 */
function drawWaiting(
  ctx: CanvasRenderingContext2D, w: number, h: number, t: number, progress: number, leftMs: number,
  stars: { x: number; y: number; z: number }[], dt: number,
) {
  // Deep background with a soft red glow in the middle.
  const bg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
  bg.addColorStop(0, '#2a0713');
  bg.addColorStop(0.55, '#10040a');
  bg.addColorStop(1, '#050306');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Stars drifting left, faster when nearer.
  for (const s of stars) {
    s.x -= dt * 0.03 * s.z;
    if (s.x < 0) { s.x = 1; s.y = Math.random(); }
    ctx.fillStyle = `rgba(255,255,255,${0.15 + s.z * 0.45})`;
    ctx.fillRect(s.x * w, s.y * h, s.z * 1.8, s.z * 1.8);
  }

  const r = Math.min(w, h) * 0.3;
  const cx = w / 2, cy = h / 2;

  // Radar grid and sweep.
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (const k of [0.45, 0.75, 1.25, 1.6]) { ctx.beginPath(); ctx.arc(cx, cy, r * k, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(cx - r * 1.7, cy); ctx.lineTo(cx + r * 1.7, cy); ctx.moveTo(cx, cy - r * 1.7); ctx.lineTo(cx, cy + r * 1.7); ctx.stroke();
  const sweep = (t / 1400) % (Math.PI * 2);
  for (let i = 0; i < 24; i++) {
    const a0 = sweep - (i / 24) * 0.9;
    ctx.fillStyle = `rgba(229,5,57,${0.16 * (1 - i / 24)})`;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r * 1.6, a0 - 0.04, a0); ctx.closePath(); ctx.fill();
  }
  ctx.restore();

  // A pulse ring every second.
  const phase = (t % 1000) / 1000;
  ctx.strokeStyle = `rgba(255,90,110,${0.5 * (1 - phase)})`;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r * (1 + phase * 0.7), 0, Math.PI * 2); ctx.stroke();

  // Countdown ring: the track, then what is left, glowing.
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(6, r * 0.09);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  if (progress > 0) {
    const start = -Math.PI / 2;
    const end = start + progress * Math.PI * 2;
    const grad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    grad.addColorStop(0, '#ff9f1c');
    grad.addColorStop(1, '#e50539');
    ctx.save();
    ctx.shadowColor = leftMs < 1000 ? 'rgba(255,159,28,0.9)' : 'rgba(229,5,57,0.85)';
    ctx.shadowBlur = 22;
    ctx.strokeStyle = grad;
    ctx.beginPath(); ctx.arc(cx, cy, r, start, end); ctx.stroke();
    // A bright dot at the ring's moving end.
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(cx + Math.cos(end) * r, cy + Math.sin(end) * r, ctx.lineWidth * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.lineCap = 'butt';
}


/** Multiplier colour bands, as in the history strip: blue, purple, pink. */
function bandColor(m: number): [number, number, number] {
  if (m >= 10) return [192, 23, 180];
  if (m >= 2) return [145, 62, 248];
  return [52, 180, 255];
}

/**
 * The flight, Aviator-style: a dark sky with a turning sunburst and a glow that
 * changes colour with the multiplier, the glowing red curve with the plane on
 * its tip (always kept fully inside the frame), the multiplier on top, and a
 * red flash when it flies away. Everything comes from the server
 * clock (`now`) and the round's start time, so every player sees the same flight.
 */
export function FlightScene({ round, rate, bettingSeconds, now, name }: {
  round: Round | null; rate: number; bettingSeconds: number; now: () => number; name?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const roundRef = useRef(round);
  roundRef.current = round;
  const [label, setLabel] = useState<{ big: string; small: string; tone: 'fly' | 'crash' | 'wait' | 'idle'; progress: number; band: number }>(
    { big: '', small: '', tone: 'idle', progress: 0, band: 0 },
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let raf = 0;
    let lastLabel = '';
    const plane = new Image();
    if (PLANE_SRC) plane.src = PLANE_SRC;
    const planeReady = () => plane.complete && plane.naturalWidth > 0;
    // Plane width on screen: about 190px on a wide game, smaller on phones.
    const planeWidth = (w: number, h: number) => Math.max(110, Math.min(200, Math.min(w / 3.8, h / 1.9)));
    let crashSeenAt = 0;
    let crashId = 0;
    let lastT = 0;
    let rayAngle = 0;
    // Drifting stars for the waiting screen (positions as fractions of the scene).
    const stars = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), z: 0.3 + Math.random() * 0.7 }));
    let glow: [number, number, number] = [52, 180, 255];

    const frame = () => {
      const r = roundRef.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = now();
      const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
      lastT = t;
      const flying = r?.status === 'flying';
      const crashed = r?.status === 'crashed';

      // Live multiplier (for colours and speed) before drawing the sky.
      let m = 1;
      let elapsed = 0;
      if (r && r.status !== 'betting' && r.started_at) {
        elapsed = (t - Date.parse(r.started_at)) / 1000;
        if (crashed) {
          m = Number(r.crash_point ?? 1);
          elapsed = Math.min(elapsed, Math.log(Math.max(m, 1)) / rate);
        } else m = multiplierAt(elapsed, rate);
      }

      // Sky.
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#0b0b10');
      bg.addColorStop(1, '#050507');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Glow, easing toward the multiplier's colour band.
      const target = crashed ? [229, 5, 57] as [number, number, number] : flying ? bandColor(m) : [229, 5, 57] as [number, number, number];
      glow = glow.map((c, i) => c + (target[i] - c) * Math.min(1, dt * 2.5)) as [number, number, number];
      // A big soft orb of light in the middle of the sky, as in the original.
      const gx = w / 2, gy = h * 0.55;
      const rg = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(w, h) * 0.55);
      const rgb = glow.map(Math.round).join(',');
      rg.addColorStop(0, `rgba(${rgb},${flying ? 0.5 : 0.16})`);
      rg.addColorStop(0.45, `rgba(${rgb},${flying ? 0.2 : 0.07})`);
      rg.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);

      // Sunburst turning around the bottom-left corner — faster in flight.
      rayAngle = (rayAngle + dt * (flying ? 0.09 : 0.02)) % (Math.PI * 2);
      ctx.save();
      ctx.translate(0, h);
      ctx.rotate(rayAngle);
      const reach = Math.hypot(w, h) * 1.4;
      const rays = ctx.createRadialGradient(0, 0, 0, 0, 0, reach);
      rays.addColorStop(0, 'rgba(255,255,255,0.075)');
      rays.addColorStop(0.6, 'rgba(255,255,255,0.03)');
      rays.addColorStop(1, 'rgba(255,255,255,0.01)');
      ctx.fillStyle = rays;
      ctx.beginPath();
      for (let i = 0; i < 40; i += 2) {
        const a0 = (i / 40) * Math.PI * 2, a1 = ((i + 1) / 40) * Math.PI * 2;
        ctx.moveTo(0, 0); ctx.arc(0, 0, reach, a0, a1); ctx.closePath();
      }
      ctx.fill();
      ctx.restore();

      // The curve starts in the bottom-left corner and uses the whole frame.
      const plotW = w, plotH = h;

      let big = '', small = '', tone: 'fly' | 'crash' | 'wait' | 'idle' = 'idle', progress = 0;
      if (r && r.status !== 'betting' && r.started_at) {
        // Scale so the whole plane (it sits ahead of and above the tip) stays
        // inside the frame: the tip never passes maxTipX / above minTipY.
        const pw = planeWidth(w, h);
        const ph = pw * (planeReady() ? plane.naturalHeight / plane.naturalWidth : 0.5);
        const maxTipX = Math.min(w - pw * (1 - TAIL.x) - 24, w * 0.7);
        const minTipY = Math.max(ph * TAIL.y + 24, h * 0.3);
        const tipM = Math.exp(rate * elapsed);
        const tMax = Math.max(9, elapsed / Math.max(0.2, maxTipX / plotW));
        const mMax = Math.max(1.8, 1 + (tipM - 1) / Math.max(0.2, (h - minTipY) / plotH));
        const px = (s: number) => (s / tMax) * plotW;
        const py = (x: number) => h - ((x - 1) / (mMax - 1)) * plotH;

        if (!crashed) {
          const tipX = px(elapsed), tipY = py(Math.exp(rate * elapsed));
          // Once the plane reaches its spot it floats there, drifting gently up
          // and down; the end of the line bends smoothly to stay on its tail.
          const pinned = tipX >= maxTipX - 1 || tipY <= minTipY + 1;
          const bob = pinned ? Math.sin(t / 650) * 6 : Math.sin(t / 400) * 2;
          const steps = 90;
          const trace = () => {
            ctx.beginPath();
            ctx.moveTo(px(0), py(1));
            for (let i = 1; i <= steps; i++) {
              const s = (elapsed * i) / steps;
              ctx.lineTo(px(s), py(Math.exp(rate * s)) + bob * (i / steps) ** 4);
            }
          };
          trace();
          ctx.lineTo(tipX, h);
          ctx.lineTo(px(0), h);
          ctx.closePath();
          const fill = ctx.createLinearGradient(0, tipY, 0, h);
          fill.addColorStop(0, 'rgba(229,5,57,0.55)');
          fill.addColorStop(1, 'rgba(229,5,57,0.12)');
          ctx.fillStyle = fill;
          ctx.fill();
          trace();
          ctx.save();
          ctx.shadowColor = 'rgba(255,30,80,0.9)';
          ctx.shadowBlur = 14;
          ctx.strokeStyle = RED;
          ctx.lineWidth = 4;
          ctx.lineCap = 'round';
          ctx.stroke();
          ctx.restore();

          if (planeReady()) {
            drawPlaneImage(ctx, plane, tipX, tipY + bob, pw, LEVEL + Math.sin(t / 900) * 0.025);
          } else {
            const back = Math.max(0, elapsed - 0.3);
            const slope = Math.atan2(py(Math.exp(rate * back)) - tipY, tipX - px(back));
            ctx.save();
            ctx.translate(tipX + 6, tipY - 10 + bob);
            ctx.rotate(-Math.max(0.06, Math.min(0.7, slope)) * 0.6);
            drawPlane(ctx, Math.max(0.9, Math.min(1.5, w / 560)), t / 18);
            ctx.restore();
          }
        } else {
          // Flew away: a red flash, and the plane leaves the screen.
          if (crashId !== r.id) { crashId = r.id; crashSeenAt = t; }
          const since = t - crashSeenAt;
          const flash = Math.max(0, 1 - since / 700);
          if (flash > 0) {
            const fg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
            fg.addColorStop(0, `rgba(229,5,57,${(0.35 * flash).toFixed(3)})`);
            fg.addColorStop(1, `rgba(229,5,57,${(0.12 * flash).toFixed(3)})`);
            ctx.fillStyle = fg;
            ctx.fillRect(0, 0, w, h);
          }
          const away = Math.min(1, since / 600);
          if (away < 1) {
            const fromX = px(elapsed), fromY = py(Math.exp(rate * elapsed));
            ctx.save();
            ctx.globalAlpha = 1 - away;
            if (planeReady()) {
              drawPlaneImage(ctx, plane, fromX + away * w * 0.6, fromY - away * h * 0.6, pw, LEVEL - 0.25 * away);
            } else {
              ctx.translate(fromX + away * w * 0.5, fromY - away * h * 0.5);
              ctx.rotate(-0.35);
              drawPlane(ctx, Math.max(0.9, Math.min(1.5, w / 560)), t / 18);
            }
            ctx.restore();
          }
        }
        big = fmtX(m);
        tone = crashed ? 'crash' : 'fly';
        small = crashed ? 'Flew away!' : '';
      } else if (r && r.status === 'betting') {
        const left = Math.max(0, Date.parse(r.betting_ends_at) - t);
        progress = Math.min(1, left / Math.max(1, bettingSeconds * 1000));
        drawWaiting(ctx, w, h, t, progress, left, stars, dt);
        big = left < 1000 ? 'Get ready!' : 'Next round starts in';
        small = (left / 1000).toFixed(1);
        tone = 'wait';
      } else {
        big = 'Connecting…';
      }

      const band = m >= 10 ? 2 : m >= 2 ? 1 : 0;
      const key = `${big}|${small}|${tone}|${progress.toFixed(3)}|${band}`;
      if (key !== lastLabel) { lastLabel = key; setLabel({ big, small, tone, progress, band }); }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [now, rate, bettingSeconds]);

  const [brand, ...rest] = (name ?? '').split(' ');
  const glowText = ['rgba(52,180,255,0.55)', 'rgba(145,62,248,0.6)', 'rgba(192,23,180,0.65)'][label.band];

  return (
    <div className="relative h-[260px] overflow-hidden rounded-2xl border border-[#2c2d30] bg-[#07070a] shadow-[inset_0_0_60px_rgba(0,0,0,0.8)] sm:h-[340px] lg:h-[420px]">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden />
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center" aria-live="polite">
        {label.tone === 'crash' && (
          <p className="mb-1 animate-[jet-pop_0.35s_ease-out] text-xl font-extrabold uppercase tracking-[0.12em] text-white sm:text-3xl">{label.small}</p>
        )}
        {label.tone === 'wait' ? (
          <div className="flex flex-col items-center">
            <span className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-[#123405]/90 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#4ade80] ring-1 ring-[#427f00]">
              <span className="size-2 animate-pulse rounded-full bg-[#4ade80] shadow-[0_0_8px_#4ade80]" /> Bets open
            </span>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.25em] text-white/60 sm:text-xs">{label.big}</p>
            <p className="text-5xl font-black tabular-nums text-white [text-shadow:0_0_24px_rgba(229,5,57,0.65)] sm:text-7xl" data-testid="countdown">
              {label.small}
              <span className="ml-1 text-xl font-extrabold text-white/60 sm:text-2xl">s</span>
            </p>
            {name && (
              <p className="mt-1 leading-none">
                {rest.length > 0 && <span className="mr-1 text-[10px] font-extrabold uppercase tracking-[0.25em] text-white/60">{brand}</span>}
                <span className="text-lg font-black italic text-[#ff3b63] [text-shadow:0_2px_14px_rgba(229,5,57,0.5)]">{rest.length ? rest.join(' ') : brand}</span>
              </p>
            )}
          </div>
        ) : (
          <p
            className={`font-black tabular-nums ${label.tone === 'idle' ? 'text-lg text-white/70' : 'text-6xl sm:text-8xl'} ${label.tone === 'crash' ? 'text-[#e50539]' : 'text-white'}`}
            style={label.tone === 'fly' ? { textShadow: `0 0 28px ${glowText}, 0 6px 24px rgba(0,0,0,0.7)` }
              : label.tone === 'crash' ? { textShadow: '0 0 30px rgba(229,5,57,0.6)' } : undefined}
          >
            {label.big}
          </p>
        )}
      </div>
    </div>
  );
}

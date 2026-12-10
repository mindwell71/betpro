'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { PITCH, PitchSim } from './pitch-sim';
import { TvCamera, type TvKits } from './tv-render';
import { atHalfTime, clockMinute, countdown } from './parts';
import type { ZoomEventView, ZoomMatchView, ZoomRoundView } from './types';

type Detail = ZoomMatchView & { round: Omit<ZoomRoundView, 'matches'> };

/** A team's kit colour (same hue as its badge). */
function hueOf(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

interface Line {
  key: string;
  minute: number;
  text: string;
  icon: string;
}

const eventKey = (e: ZoomEventView, i: number) => `${i}:${e.minute}:${e.type}:${e.side}`;

/**
 * "Watch": the match played out on an animated pitch. The score, goals, cards and clock come from
 * the server (the locked result, revealed minute by minute); the movement in between is animation.
 */
export function MatchViewer({ matchId, product, onClose }: { matchId: number; product: 'zoom' | 'virtual'; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const sim = useRef<PitchSim | null>(null);
  const seen = useRef(new Set<string>());
  const behindSince = useRef(0);
  const [m, setM] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [score, setScore] = useState({ home: 0, away: 0 });
  const [banner, setBanner] = useState<{ text: string; tone: 'goal' | 'yellow' | 'red' } | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const mRef = useRef<Detail | null>(null);
  const scoreRef = useRef({ home: 0, away: 0 });
  scoreRef.current = score;
  // TV camera (default) or the tactical view from above.
  const [view, setView] = useState<'tv' | 'pitch'>('tv');
  const viewRef = useRef(view);
  viewRef.current = view;
  const tv = useRef(new TvCamera());

  // Poll the match (events up to the current minute) every 2 seconds.
  useEffect(() => {
    let live = true;
    const load = async () => {
      const r = await fetch(`/zoom-football/feed?view=match&id=${matchId}&product=${product}`, { cache: 'no-store' }).catch(() => null);
      if (!live) return;
      if (!r?.ok) {
        if (!mRef.current) setError('This match could not be loaded.');
        return;
      }
      const d = (await r.json()) as Detail;
      const first = !mRef.current;
      mRef.current = d;
      setM(d);
      if (first) {
        const s = new PitchSim(matchId);
        const minute = clockMinute(d.round, Date.now());
        if (minute > 45) s.secondHalf = true;
        if (d.status === 'finished') s.setFullTime();
        else if (d.status === 'live') atHalfTime(d.round, Date.now()) ? s.setHalfTime() : s.kickoff(s.secondHalf ? 1 : 0);
        sim.current = s;
        // What already happened is shown as it is, not played again.
        d.events.forEach((e, i) => seen.current.add(eventKey(e, i)));
        setScore(d.score ?? { home: 0, away: 0 });
        setLines(
          d.events
            .filter((e) => e.type !== 'yellow' || d.events.length < 12)
            .map((e, i) => ({ key: eventKey(e, i), minute: e.minute, icon: e.type === 'goal' ? '⚽' : e.type === 'red' ? '🟥' : '🟨', text: `${e.type === 'goal' ? 'Goal' : e.type === 'red' ? 'Red card' : 'Yellow card'} · ${e.side === 'home' ? d.home.name : d.away.name}` }))
            .reverse(),
        );
        return;
      }
      // New events since the last look: goals are played out on the pitch, cards shown.
      d.events.forEach((e, i) => {
        const k = eventKey(e, i);
        if (seen.current.has(k)) return;
        seen.current.add(k);
        const team = e.side === 'home' ? d.home.name : d.away.name;
        if (e.type === 'goal') sim.current?.queueGoal(e.side === 'home' ? 0 : 1);
        else {
          setBanner({ text: `${e.type === 'red' ? 'Red' : 'Yellow'} card · ${team}`, tone: e.type === 'red' ? 'red' : 'yellow' });
          setTimeout(() => setBanner((b) => (b?.tone === 'goal' ? b : null)), 2500);
          setLines((l) => [{ key: k, minute: e.minute, icon: e.type === 'red' ? '🟥' : '🟨', text: `${e.type === 'red' ? 'Red card' : 'Yellow card'} · ${team}` }, ...l].slice(0, 30));
        }
      });
    };
    void load();
    const t = setInterval(load, 2000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [matchId, product]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  // The animation loop: move, follow the clock, draw.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastSecond = 0;
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const dt = (t - last) / 1000;
      last = t;
      const s = sim.current;
      const d = mRef.current;
      const c = canvas.current;
      if (!s || !d || !c) return;
      const nowMs = Date.now();
      if (nowMs - lastSecond > 250) {
        lastSecond = nowMs;
        setNow(nowMs);
      }
      // Follow the real clock: kick-off, half time, second half, full time.
      const k = Date.parse(d.round.kickoffAt);
      const e = Date.parse(d.round.endsAt);
      if (nowMs >= e) {
        if (s.phase !== 'fulltime' && s.phase !== 'goal') s.setFullTime();
      } else if (nowMs >= k) {
        const minute = clockMinute(d.round, nowMs);
        if (atHalfTime(d.round, nowMs)) s.setHalfTime();
        else if (minute > 45 && !s.secondHalf) s.startSecondHalf();
        else if (s.phase === 'prematch' || (s.phase === 'halftime' && !atHalfTime(d.round, nowMs))) s.kickoff(s.secondHalf ? 1 : 0);
      }
      s.step(dt);
      for (const n of s.notes.splice(0)) {
        const team = n.team === 0 ? d.home.name : d.away.name;
        const minute = clockMinute(d.round, nowMs);
        if (n.kind === 'goal') {
          setScore((sc) => (n.team === 0 ? { ...sc, home: sc.home + 1 } : { ...sc, away: sc.away + 1 }));
          setBanner({ text: `GOAL! ${team}`, tone: 'goal' });
          setTimeout(() => setBanner(null), 3200);
          setLines((l) => [{ key: `g${nowMs}`, minute, icon: '⚽', text: `GOAL! ${team}` }, ...l].slice(0, 30));
        } else {
          setLines((l) => [{ key: `n${nowMs}${n.kind}`, minute, icon: n.kind === 'save' ? '🧤' : '↗️', text: n.kind === 'save' ? `Shot by ${team}, saved by the keeper` : `${team} shoot just wide` }, ...l].slice(0, 30));
        }
      }
      if (viewRef.current === 'tv') {
        const sc = scoreRef.current;
        const clock = nowMs < k ? '0:00' : nowMs >= e ? 'FT' : atHalfTime(d.round, nowMs) ? 'HT' : `${clockMinute(d.round, nowMs)}'`;
        tv.current.draw(c, s, kitsFor(d.home.name, d.away.name), { homeShort: d.home.short, awayShort: d.away.short, score: `${sc.home}-${sc.away}`, clock }, dt);
      } else {
        c.style.height = '';
        draw(c, s, hueOf(d.home.name), hueOf(d.away.name));
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // The official score always wins: at full time, or if a goal could not be played out within 8 seconds.
  useEffect(() => {
    if (!m?.score) return;
    const behind = m.score.home !== score.home || m.score.away !== score.away;
    if (!behind) {
      behindSince.current = 0;
      return;
    }
    if (m.status === 'finished') {
      setScore(m.score);
      return;
    }
    if (!behindSince.current) behindSince.current = Date.now();
    else if (Date.now() - behindSince.current > 8000) {
      behindSince.current = 0;
      setScore(m.score);
    }
  }, [m, score, now]);

  const ht = m ? atHalfTime(m.round, now) : false;
  const minute = m ? clockMinute(m.round, now) : 0;
  const status = !m ? '' : now < Date.parse(m.round.kickoffAt) ? `Kick-off in ${countdown(m.round.kickoffAt, now)}` : now >= Date.parse(m.round.endsAt) ? 'Full time' : ht ? 'Half time' : `${minute}'`;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/80 sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={m ? `Watch ${m.home.name} v ${m.away.name}` : 'Watch'} className="flex max-h-[100dvh] w-full max-w-3xl flex-col overflow-hidden bg-[#06130b] text-white sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 bg-black/60 px-3 py-2">
          <span className="flex items-center gap-1.5 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-black tracking-wider">
            <span className="size-1.5 animate-pulse rounded-full bg-white" aria-hidden /> LIVE
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-white/70">{m ? `${m.round.league.name} · Round ${m.round.round}` : 'Loading…'}</span>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 hover:bg-white/10">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        {error && <p role="alert" className="m-4 rounded-xl bg-red-500/20 p-3 text-sm">{error}</p>}
        {m && (
          <>
            {/* Scoreboard */}
            <div className="flex items-center justify-center gap-3 bg-gradient-to-b from-black/70 to-transparent px-3 py-2">
              <span className="flex-1 truncate text-right text-sm font-bold sm:text-base">{m.home.name}</span>
              <span className="flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-lg font-black tabular-nums text-navy-900" data-testid="watch-score">
                {score.home} - {score.away}
              </span>
              <span className="flex-1 truncate text-sm font-bold sm:text-base">{m.away.name}</span>
            </div>
            <div className="flex items-center justify-center gap-3">
              <p className="text-center text-xs font-bold tabular-nums text-amber-300" data-testid="watch-clock">{status}</p>
              <div role="group" aria-label="Camera" className="flex rounded-full bg-white/10 p-0.5 text-[11px] font-bold">
                {(['tv', 'pitch'] as const).map((v) => (
                  <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`rounded-full px-2.5 py-0.5 ${view === v ? 'bg-white text-navy-900' : 'text-white/80'}`}>
                    {v === 'tv' ? 'TV view' : 'Pitch view'}
                  </button>
                ))}
              </div>
            </div>
            <div className="relative px-2 py-2">
              <canvas ref={canvas} className="block h-auto w-full rounded-xl" aria-label="The match on the pitch" role="img" />
              {banner && (
                <div role="status" className={`pointer-events-none absolute inset-x-0 top-1/3 mx-auto w-fit rounded-2xl px-6 py-3 text-center font-black shadow-2xl ${banner.tone === 'goal' ? 'animate-bounce bg-amber-400 text-2xl text-navy-900 sm:text-4xl' : banner.tone === 'red' ? 'bg-red-600 text-lg' : 'bg-yellow-300 text-lg text-navy-900'}`}>
                  {banner.text}
                </div>
              )}
              {(ht || status === 'Full time' || status.startsWith('Kick-off')) && !banner && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <span className="rounded-2xl bg-black/70 px-5 py-2.5 text-lg font-black">
                    {ht ? `Half time ${score.home}-${score.away}` : status === 'Full time' ? `Full time ${score.home}-${score.away}` : status}
                  </span>
                </div>
              )}
            </div>
            <ul aria-label="Match events" className="max-h-36 space-y-1 overflow-y-auto px-4 pb-4 text-xs text-white/85 sm:max-h-44">
              {lines.length === 0 ? (
                <li className="text-white/50">Kick-off… events appear here as they happen.</li>
              ) : (
                lines.map((l) => (
                  <li key={l.key} className="flex gap-2">
                    <span className="w-8 shrink-0 font-bold tabular-nums text-amber-300">{l.minute}&apos;</span>
                    <span aria-hidden>{l.icon}</span>
                    <span>{l.text}</span>
                  </li>
                ))
              )}
            </ul>
            <p className="px-4 pb-3 text-[10px] text-white/40">Animated match: the score, goals, cards and time come from the official result of this match; the movement between them is animation.</p>
          </>
        )}
      </div>
    </div>
  );
}

/** Draws the pitch, the players and the ball. */
function draw(c: HTMLCanvasElement, s: PitchSim, homeHue: number, awayHue: number) {
  const margin = 4;
  const ratio = window.devicePixelRatio || 1;
  const cssW = c.clientWidth || 600;
  const scale = cssW / (PITCH.w + margin * 2);
  const cssH = (PITCH.h + margin * 2) * scale;
  if (c.width !== Math.round(cssW * ratio) || c.height !== Math.round(cssH * ratio)) {
    c.width = Math.round(cssW * ratio);
    c.height = Math.round(cssH * ratio);
    c.style.height = `${cssH}px`;
  }
  const g = c.getContext('2d');
  if (!g) return;
  g.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * scale * margin, ratio * scale * margin);
  // Grass with mowing stripes.
  g.fillStyle = '#1f7a3a';
  g.fillRect(-margin, -margin, PITCH.w + margin * 2, PITCH.h + margin * 2);
  for (let i = 0; i < 12; i++) {
    g.fillStyle = i % 2 ? '#238443' : '#1d7537';
    g.fillRect((PITCH.w / 12) * i, 0, PITCH.w / 12, PITCH.h);
  }
  // Lines.
  g.strokeStyle = 'rgba(255,255,255,0.85)';
  g.lineWidth = 0.35;
  g.strokeRect(0, 0, PITCH.w, PITCH.h);
  g.beginPath();
  g.moveTo(PITCH.w / 2, 0);
  g.lineTo(PITCH.w / 2, PITCH.h);
  g.stroke();
  g.beginPath();
  g.arc(PITCH.w / 2, PITCH.h / 2, 9.15, 0, Math.PI * 2);
  g.stroke();
  for (const side of [0, 1]) {
    const x = side ? PITCH.w : 0;
    const d = side ? -1 : 1;
    g.strokeRect(side ? x - 16.5 : x, 34 - 20.16, 16.5, 40.32);
    g.strokeRect(side ? x - 5.5 : x, 34 - 9.16, 5.5, 18.32);
    g.beginPath();
    g.arc(x + d * 11, 34, 9.15, side ? Math.PI - 0.93 : -0.93, side ? Math.PI + 0.93 : 0.93);
    g.stroke();
    // Goal.
    g.fillStyle = 'rgba(255,255,255,0.25)';
    g.fillRect(side ? x : x - 2, 34 - PITCH.goalHalf, 2, PITCH.goalHalf * 2);
    g.strokeRect(side ? x : x - 2, 34 - PITCH.goalHalf, 2, PITCH.goalHalf * 2);
  }
  g.fillStyle = 'white';
  g.beginPath();
  g.arc(PITCH.w / 2, 34, 0.4, 0, Math.PI * 2);
  g.fill();
  // Kits: the away side in white if the colours are too alike.
  const close = Math.min(Math.abs(homeHue - awayHue), 360 - Math.abs(homeHue - awayHue)) < 50;
  const kit = (team: 0 | 1, gk: boolean) => (gk ? (team === 0 ? '#facc15' : '#22d3ee') : team === 0 ? `hsl(${homeHue} 75% 45%)` : close ? '#f8fafc' : `hsl(${awayHue} 75% 45%)`);
  // Players (shadow, body, number).
  for (const p of s.players) {
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.beginPath();
    g.ellipse(p.x + 0.3, p.y + 0.6, 1.6, 0.85, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = kit(p.team, p.gk);
    g.beginPath();
    g.arc(p.x, p.y, 1.65, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.lineWidth = 0.15;
    g.stroke();
    g.fillStyle = p.team === 1 && close && !p.gk ? '#0f172a' : '#fff';
    g.font = 'bold 1.6px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(p.num), p.x, p.y + 0.05);
  }
  // Ball (lifted when in the air).
  const b = s.ball;
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath();
  g.ellipse(b.x + 0.2 + b.z * 0.6, b.y + 0.3 + b.z * 0.6, 0.55, 0.35, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(b.x, b.y - b.z * 0.5, 0.55 + b.z * 0.12, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#111';
  g.lineWidth = 0.12;
  g.stroke();
}

/** Kits for the TV view: the badge colours; the away side in white if the two are too alike. */
function kitsFor(home: string, away: string): TvKits {
  const h = hueOf(home);
  const a = hueOf(away);
  const close = Math.min(Math.abs(h - a), 360 - Math.abs(h - a)) < 50;
  return {
    home: `hsl(${h} 75% 45%)`,
    away: close ? '#f8fafc' : `hsl(${a} 75% 45%)`,
    homeKeeper: '#facc15',
    awayKeeper: '#22d3ee',
    homeText: '#fff',
    awayText: close ? '#0f172a' : '#fff',
  };
}

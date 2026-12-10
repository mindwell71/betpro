'use client';

import { useEffect, useRef, useState } from 'react';
import type { MatchDetail } from '@betpro/shared';

type Info = NonNullable<MatchDetail['info']>;
type Ev = Info['events'][number];

const LABEL: Record<Ev['type'], string> = {
  goal: 'GOAL!',
  own_goal: 'OWN GOAL',
  penalty: 'PENALTY GOAL!',
  missed_penalty: 'Penalty missed',
  yellow: 'Yellow card',
  red: 'Red card',
  sub: 'Substitution',
  var: 'VAR check',
};

const ICON: Record<Ev['type'], string> = {
  goal: '⚽',
  own_goal: '⚽',
  penalty: '⚽',
  missed_penalty: '✖',
  yellow: '🟨',
  red: '🟥',
  sub: '⇄',
  var: '📺',
};

const isGoal = (t: Ev['type']) => t === 'goal' || t === 'own_goal' || t === 'penalty';

function num(v: string | undefined) {
  return v ? Number.parseFloat(v.replace('%', '')) || 0 : 0;
}

function stat(stats: Info['stats'], type: string) {
  const s = stats.find((x) => x.type === type);
  return s ? { home: num(s.home), away: num(s.away), found: true } : { home: 0, away: 0, found: false };
}

function eventKey(e: Ev) {
  return `${e.minute}-${e.extra ?? 0}-${e.side}-${e.type}-${e.player ?? ''}`;
}

/**
 * Where an event is drawn on the pitch (percent of width / height). Home attacks to the right.
 * Goals sit in front of the goal being attacked, cards in midfield, substitutions at the touchline.
 */
function spot(e: Ev): { x: number; y: number } {
  const attacking = e.type === 'own_goal' ? (e.side === 'home' ? 'away' : 'home') : e.side;
  const goalX = attacking === 'home' ? 88 : 12;
  switch (e.type) {
    case 'goal':
    case 'own_goal':
      return { x: goalX, y: 50 };
    case 'penalty':
    case 'missed_penalty':
      return { x: attacking === 'home' ? 83 : 17, y: 50 };
    case 'sub':
      return { x: e.side === 'home' ? 40 : 60, y: 92 };
    case 'var':
      return { x: 50, y: 12 };
    default:
      return { x: e.side === 'home' ? 42 : 58, y: 50 };
  }
}

/**
 * Live match tracker for a real football match. It shows only what the official data feed
 * reports — clock, score, goals, cards, substitutions, VAR, possession, shots and corners —
 * on a pitch. The feed does not send the ball's position, so none is drawn or guessed.
 */
export function MatchTracker({ info, minute, home, away, score }: { info: Info; minute: number | null | undefined; home: string; away: string; score: { home: number; away: number } | null | undefined }) {
  const events = [...info.events].sort((a, b) => a.minute + (a.extra ?? 0) / 100 - (b.minute + (b.extra ?? 0) / 100));
  const latest = events.at(-1);
  const [tab, setTab] = useState<'tracker' | 'events' | 'stats'>('tracker');
  // A new event flashes big on the pitch for a while, then stays as a small marker.
  const seen = useRef<string | null>(latest ? eventKey(latest) : null);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!latest) return;
    const k = eventKey(latest);
    if (seen.current === k) return;
    seen.current = k;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 12_000);
    return () => clearTimeout(t);
  }, [latest]);

  const possession = stat(info.stats, 'Ball Possession');
  const shots = stat(info.stats, 'Total Shots');
  const onTarget = stat(info.stats, 'Shots on Goal');
  const corners = stat(info.stats, 'Corner Kicks');
  const homePos = possession.found && possession.home + possession.away > 0 ? Math.round((possession.home / (possession.home + possession.away)) * 100) : null;
  // Pressure: shots on target count most, then shots and corners. Only real counts are used.
  const pressure = (side: 'home' | 'away') => onTarget[side] * 3 + shots[side] * 1.5 + corners[side];
  const pTotal = pressure('home') + pressure('away');
  const homePressure = pTotal > 0 ? Math.round((pressure('home') / pTotal) * 100) : null;

  const half = minute == null ? null : minute > 90 ? 'Extra time' : minute > 45 ? '2nd half' : '1st half';
  const state = latest && flash ? LABEL[latest.type] : 'Ball in play';

  return (
    <section id="tracker" className="scroll-mt-20 overflow-hidden rounded-2xl bg-white ring-1 ring-line" aria-label="Live match tracker">
      <div className="flex items-center justify-between gap-2 bg-[#0b1f17] px-3 py-2 text-white">
        <span className="flex items-center gap-1.5 text-xs font-bold">
          <span className="size-2 animate-pulse rounded-full bg-red-500" aria-hidden /> LIVE TRACKER
        </span>
        <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-bold tabular-nums" data-testid="tracker-clock">
          {half ?? 'Live'}
          {minute != null ? ` | ${minute}'` : ''}
        </span>
      </div>

      <div role="tablist" aria-label="Tracker views" className="flex border-b border-line text-sm font-semibold">
        {(
          [
            ['tracker', 'Pitch'],
            ['events', 'Events'],
            ['stats', 'Stats'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex-1 py-2 ${tab === k ? 'border-b-2 border-brand-600 text-brand-700' : 'text-muted hover:text-ink'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'tracker' && (
        <div className="p-3">
          <div className="mb-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm font-bold">
            <span className="truncate">{home}</span>
            <span className="rounded-md bg-ink px-2 py-0.5 tabular-nums text-white">{score ? `${score.home} - ${score.away}` : '0 - 0'}</span>
            <span className="truncate text-right">{away}</span>
          </div>
          <Pitch homePos={homePos} latest={latest} flash={flash} events={events} home={home} away={away} state={state} />
          <ul className="mx-auto mt-3 max-w-2xl space-y-2 text-xs">
            <Bar label="Possession" left={homePos} suffix="%" />
            <Bar label="Pressure (shots, on target, corners)" left={homePressure} suffix="%" />
            <Counts label="Shots" a={shots} />
            <Counts label="Shots on target" a={onTarget} />
            <Counts label="Corners" a={corners} />
          </ul>
        </div>
      )}

      {tab === 'events' && (
        <ol className="divide-y divide-line px-3 py-1 text-sm" aria-label="Tracker events">
          {events.length === 0 && <li className="py-4 text-center text-muted">No goals, cards or substitutions yet.</li>}
          {[...events].reverse().map((e) => (
            <li key={eventKey(e)} className="flex items-center gap-2 py-2">
              <span className="w-10 shrink-0 text-xs font-bold tabular-nums text-muted">
                {e.minute}
                {e.extra ? `+${e.extra}` : ''}'
              </span>
              <span aria-hidden className="w-5 text-center">
                {ICON[e.type]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="font-semibold">{LABEL[e.type].replace('!', '')}</span>
                {e.player ? ` · ${e.player}` : ''}
                <span className="block text-xs text-muted">{e.side === 'home' ? home : away}</span>
              </span>
            </li>
          ))}
        </ol>
      )}

      {tab === 'stats' && (
        <ul className="space-y-2 p-3 text-xs" aria-label="Tracker statistics">
          {info.stats.length === 0 && <li className="py-4 text-center text-sm text-muted">Statistics will appear once the feed sends them.</li>}
          {info.stats.map((s) => {
            const h = num(s.home);
            const a = num(s.away);
            return <Bar key={s.type} label={s.type === 'expected_goals' ? 'Expected goals (xG)' : s.type} left={h + a > 0 ? Math.round((h / (h + a)) * 100) : null} raw={[s.home, s.away]} />;
          })}
        </ul>
      )}

      <p className="border-t border-line px-3 py-2 text-[11px] text-muted">Live data from the official match feed, updated about every minute. Ball position isn&apos;t tracked.</p>
    </section>
  );
}

function Pitch({ homePos, latest, flash, events, home, away, state }: { homePos: number | null; latest: Ev | undefined; flash: boolean; events: Ev[]; home: string; away: string; state: string }) {
  const p = latest ? spot(latest) : null;
  const goal = latest && isGoal(latest.type) && flash;
  return (
    <div className="relative mx-auto aspect-[16/10] w-full max-w-2xl overflow-hidden rounded-xl bg-[#1f7a3d]" data-testid="tracker-pitch">
      {/* Mowing stripes */}
      <div className="absolute inset-0 bg-[repeating-linear-gradient(90deg,rgba(255,255,255,0.06)_0_10%,transparent_10%_20%)]" aria-hidden />
      {/* Possession: the side in control is shaded in its half */}
      {homePos != null && (
        <div
          className="absolute inset-y-0 transition-all duration-1000"
          style={
            homePos >= 50
              ? {
                  left: '50%',
                  width: `${(homePos - 50) * 2}%`,
                  background: 'linear-gradient(90deg,rgba(59,130,246,0.0),rgba(59,130,246,0.35))',
                }
              : {
                  right: '50%',
                  width: `${(50 - homePos) * 2}%`,
                  background: 'linear-gradient(270deg,rgba(239,68,68,0.0),rgba(239,68,68,0.35))',
                }
          }
          aria-hidden
        />
      )}
      <svg viewBox="0 0 160 100" className="absolute inset-0 size-full" aria-hidden>
        <g fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="0.6">
          <rect x="3" y="3" width="154" height="94" />
          <line x1="80" y1="3" x2="80" y2="97" />
          <circle cx="80" cy="50" r="12" />
          <rect x="3" y="25" width="22" height="50" />
          <rect x="135" y="25" width="22" height="50" />
          <rect x="3" y="38" width="8" height="24" />
          <rect x="149" y="38" width="8" height="24" />
          <path d="M25 42 A10 10 0 0 1 25 58" />
          <path d="M135 42 A10 10 0 0 0 135 58" />
          <rect x="0.5" y="44" width="2.5" height="12" />
          <rect x="157" y="44" width="2.5" height="12" />
        </g>
        <circle cx="80" cy="50" r="0.9" fill="white" />
        <circle cx="17" cy="50" r="0.7" fill="white" />
        <circle cx="143" cy="50" r="0.7" fill="white" />
      </svg>
      <span className="absolute left-2 top-1.5 max-w-[40%] truncate rounded bg-blue-600/80 px-1.5 text-[10px] font-bold text-white">{home} →</span>
      <span className="absolute right-2 top-1.5 max-w-[40%] truncate rounded bg-red-600/80 px-1.5 text-[10px] font-bold text-white">← {away}</span>

      {/* Earlier goals and cards as small dots where they happened */}
      {events.slice(0, -1).map((e) => {
        const s = spot(e);
        return (
          <span
            key={eventKey(e)}
            className={`absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${e.side === 'home' ? 'bg-blue-300' : 'bg-red-300'} opacity-60`}
            style={{
              left: `${s.x}%`,
              top: `${s.y + ((e.minute % 7) - 3) * 3}%`,
            }}
            aria-hidden
          />
        );
      })}

      {latest && p && (
        <div className="absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-700" style={{ left: `${p.x}%`, top: `${p.y}%` }}>
          <span
            className={`absolute left-1/2 top-1/2 size-10 -translate-x-1/2 -translate-y-1/2 rounded-full ${latest.side === 'home' ? 'bg-blue-400' : 'bg-red-400'} ${flash ? 'animate-ping opacity-60' : 'opacity-0'}`}
            aria-hidden
          />
          <span className={`relative grid size-6 place-items-center rounded-full text-xs shadow ring-2 ring-white ${latest.side === 'home' ? 'bg-blue-600' : 'bg-red-600'}`} aria-hidden>
            {ICON[latest.type]}
          </span>
        </div>
      )}

      {/* The match ball: on the centre spot while play goes on, and it moves to where the latest
          real event happened while that event is shown (into the net for a goal, the penalty spot,
          the place of a card). It never moves on its own: the feed has no ball position. */}
      <Ball at={flash && latest && latest.type !== 'sub' && latest.type !== 'var' ? ballSpot(latest) : { x: 50, y: 50 }} spinning={!flash} />

      {/* What is happening now */}
      <div className="absolute inset-x-0 bottom-2 flex justify-center" role="status" aria-live="polite">
        <span
          className={`max-w-[90%] truncate rounded-lg px-3 py-1 text-center text-xs font-bold shadow ${goal ? 'bg-amber-400 text-ink text-base' : flash ? 'bg-white text-ink' : 'bg-black/45 text-white'}`}
          data-testid="tracker-state"
        >
          {flash && latest ? (
            <>
              {state} {latest.minute}
              {latest.extra ? `+${latest.extra}` : ''}&apos; · {latest.player ?? (latest.side === 'home' ? home : away)}
            </>
          ) : latest ? (
            <>
              {state} · last: {LABEL[latest.type].replace('!', '')} {latest.minute}&apos; ({latest.side === 'home' ? home : away})
            </>
          ) : (
            state
          )}
        </span>
      </div>
    </div>
  );
}

/** Where the ball sits for an event: in the back of the net for a goal, otherwise the event's place. */
function ballSpot(e: Ev): { x: number; y: number } {
  const s = spot(e);
  if (isGoal(e.type)) return { x: s.x > 50 ? 98.6 : 1.4, y: 50 };
  return { x: s.x, y: s.y };
}

/** A classic black-and-white football (truncated icosahedron look), drawn in SVG. */
function Ball({ at, spinning }: { at: { x: number; y: number }; spinning: boolean }) {
  return (
    <div
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 transition-[left,top] duration-1000 ease-out"
      style={{ left: `${at.x}%`, top: `${at.y}%` }}
      data-testid="tracker-ball"
      aria-hidden
    >
      <span className="absolute left-1/2 top-[85%] h-1.5 w-5 -translate-x-1/2 rounded-full bg-black/35 blur-[1px]" />
      <svg viewBox="0 0 100 100" className={`relative size-5 drop-shadow sm:size-6 ${spinning ? 'animate-[spin_6s_linear_infinite]' : ''}`}>
        <defs>
          <radialGradient id="ball-shade" cx="35%" cy="30%" r="75%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="70%" stopColor="#e5e7eb" />
            <stop offset="100%" stopColor="#9ca3af" />
          </radialGradient>
        </defs>
        <circle cx="50" cy="50" r="48" fill="url(#ball-shade)" stroke="#111827" strokeWidth="2" />
        <polygon points="50,30 69,44 62,66 38,66 31,44" fill="#111827" />
        <g fill="#111827">
          <polygon points="50,2.5 62,10 58,20 42,20 38,10" />
          <polygon points="95,40 97.5,55 88,62 80,52 85,40" />
          <polygon points="80,88 68,96 60,88 66,77 78,78" />
          <polygon points="20,88 22,78 34,77 40,88 32,96" />
          <polygon points="5,40 15,40 20,52 12,62 2.5,55" />
        </g>
        <g stroke="#111827" strokeWidth="2.2" fill="none">
          <line x1="50" y1="30" x2="50" y2="20" />
          <line x1="69" y1="44" x2="82" y2="40" />
          <line x1="62" y1="66" x2="68" y2="78" />
          <line x1="38" y1="66" x2="32" y2="78" />
          <line x1="31" y1="44" x2="18" y2="40" />
        </g>
      </svg>
    </div>
  );
}

function Bar({ label, left, suffix = '', raw }: { label: string; left: number | null; suffix?: string; raw?: [string, string] }) {
  return (
    <li>
      <div className="mb-0.5 flex justify-between font-semibold tabular-nums">
        <span>{raw ? raw[0] : left != null ? `${left}${suffix}` : '–'}</span>
        <span className="text-muted">{label}</span>
        <span>{raw ? raw[1] : left != null ? `${100 - left}${suffix}` : '–'}</span>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-surface">
        <div className="bg-blue-600 transition-all duration-700" style={{ width: `${left ?? 50}%`, opacity: left == null ? 0.25 : 1 }} />
        <div className="flex-1 bg-red-500" style={{ opacity: left == null ? 0.25 : 1 }} />
      </div>
    </li>
  );
}

function Counts({ label, a }: { label: string; a: { home: number; away: number; found: boolean } }) {
  if (!a.found) return null;
  return (
    <li className="flex justify-between font-semibold tabular-nums">
      <span>{a.home}</span>
      <span className="text-muted">{label}</span>
      <span>{a.away}</span>
    </li>
  );
}

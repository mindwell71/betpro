'use client';

import { useEffect, useState } from 'react';
import type { SlipLeg, ZoomMatchView, ZoomRoundView, ZoomTeam } from './types';

/** The current time, every second, adjusted to the server's clock. */
export function useNow(offsetMs: number) {
  const [now, setNow] = useState(() => Date.now() + offsetMs);
  useEffect(() => {
    setNow(Date.now() + offsetMs);
    const t = setInterval(() => setNow(Date.now() + offsetMs), 1000);
    return () => clearInterval(t);
  }, [offsetMs]);
  return now;
}

export const fmtOdds = (milli: number) => (milli / 1000).toFixed(2);
export const usd = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The match minute shown on the clock, from the round's times (ticks every second): first half 1–45, then 45–90. */
export function clockMinute(r: Pick<ZoomRoundView, 'kickoffAt' | 'endsAt' | 'halftimeSeconds'>, now: number) {
  const k = Date.parse(r.kickoffAt);
  const e = Date.parse(r.endsAt);
  const ht = (r.halftimeSeconds ?? 0) * 1000;
  const half = (e - k - ht) / 2;
  const t = now - k;
  if (t <= 0) return 0;
  if (now >= e) return 90;
  if (t < half) return Math.max(1, Math.floor((t / half) * 45));
  if (t < half + ht) return 45;
  return Math.min(90, 45 + Math.floor(((t - half - ht) / half) * 45));
}

/** True during the half-time pause (if the round has one). */
export function atHalfTime(r: Pick<ZoomRoundView, 'kickoffAt' | 'endsAt' | 'halftimeSeconds'>, now: number) {
  const ht = (r.halftimeSeconds ?? 0) * 1000;
  if (!ht) return false;
  const k = Date.parse(r.kickoffAt);
  const half = (Date.parse(r.endsAt) - k - ht) / 2;
  return now - k >= half && now - k < half + ht;
}

export function countdown(toIso: string, now: number) {
  const s = Math.max(0, Math.round((Date.parse(toIso) - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A coloured badge with the team's short name (no club crests). */
export function TeamBadge({ team, size = 'sm' }: { team: ZoomTeam; size?: 'sm' | 'lg' }) {
  let h = 0;
  for (const ch of team.name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-full font-black text-white ring-2 ring-white/70 ${size === 'lg' ? 'size-10 text-xs' : 'size-7 text-[9px]'}`}
      style={{ background: `linear-gradient(135deg, hsl(${h} 70% 42%), hsl(${(h + 40) % 360} 75% 30%))` }}
      aria-hidden
    >
      {team.short}
    </span>
  );
}

export function OddsButton({
  label,
  odds,
  selected,
  disabled,
  onClick,
  ariaLabel,
}: {
  label: string;
  odds?: number;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || !odds}
      aria-pressed={selected}
      aria-label={ariaLabel}
      className={`flex min-h-10 min-w-0 flex-1 flex-col items-center justify-center rounded-lg px-1 py-1 text-center leading-tight transition ${
        selected ? 'bg-go-600 text-white shadow-sm shadow-go-600/40' : 'bg-surface text-ink hover:bg-go-50'
      } disabled:cursor-not-allowed disabled:opacity-40`}
    >
      <span className={`text-[10px] font-semibold ${selected ? 'text-white/85' : 'text-muted'}`}>{label}</span>
      <span className="text-sm font-extrabold tabular-nums">{odds ? fmtOdds(odds) : '–'}</span>
    </button>
  );
}

const ICON = { goal: '⚽', yellow: '🟨', red: '🟥' } as const;

/** One match: teams, clock or kick-off, score, the last events, and quick odds when open. */
export function MatchRow({
  m,
  round,
  now,
  slip,
  toggle,
  onMore,
  onWatch,
}: {
  m: ZoomMatchView;
  round: ZoomRoundView;
  now: number;
  slip: SlipLeg[];
  toggle: (leg: SlipLeg) => void;
  onMore?: () => void;
  onWatch?: () => void;
}) {
  const minute = round.status === 'upcoming' ? 0 : clockMinute(round, now);
  const open = round.bettingOpen && Date.parse(round.kickoffAt) - now > 5000;
  const picked = (market: string, pick: string) => slip.some((l) => l.matchId === m.id && l.market === market && l.pick === pick);
  const leg = (market: string, pick: string, pickLabel: string): SlipLeg => ({
    matchId: m.id,
    roundId: round.id,
    kickoffAt: round.kickoffAt,
    market,
    pick,
    odds: m.odds[market]?.[pick] ?? 0,
    matchLabel: `${m.home.name} v ${m.away.name}`,
    pickLabel,
  });
  const recent = m.events.filter((e) => e.type !== 'yellow').slice(-3);
  return (
    <li className="px-3 py-2.5" aria-label={`${m.home.name} v ${m.away.name}`}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          {(['home', 'away'] as const).map((side) => (
            <div key={side} className="flex items-center gap-2">
              <TeamBadge team={m[side]} />
              <span className="truncate text-sm font-semibold">{m[side].name}</span>
              {m.events.some((e) => e.side === side && e.type === 'red') && <span className="text-[10px]" aria-label="red card">🟥</span>}
            </div>
          ))}
        </div>
        {m.score ? (
          <div className="flex flex-col items-center">
            <span className={`text-[11px] font-bold tabular-nums ${round.status === 'live' ? 'text-red-600' : 'text-muted'}`}>{round.status === 'live' ? (atHalfTime(round, now) ? 'HT' : `${minute}'`) : 'FT'}</span>
            <span className="flex flex-col text-lg font-black tabular-nums leading-tight" data-testid={`score-${m.id}`}>
              <span>{m.score.home}</span>
              <span>{m.score.away}</span>
            </span>
          </div>
        ) : (
          <div className="grid w-full max-w-[13.5rem] grid-cols-3 gap-1">
            <OddsButton label="1" odds={m.odds['1x2']?.['1']} selected={picked('1x2', '1')} disabled={!open} onClick={() => toggle(leg('1x2', '1', `${m.home.name} to win`))} ariaLabel={`${m.home.name} to win at ${fmtOdds(m.odds['1x2']?.['1'] ?? 0)}`} />
            <OddsButton label="X" odds={m.odds['1x2']?.X} selected={picked('1x2', 'X')} disabled={!open} onClick={() => toggle(leg('1x2', 'X', 'Draw'))} ariaLabel={`Draw in ${m.home.name} v ${m.away.name} at ${fmtOdds(m.odds['1x2']?.X ?? 0)}`} />
            <OddsButton label="2" odds={m.odds['1x2']?.['2']} selected={picked('1x2', '2')} disabled={!open} onClick={() => toggle(leg('1x2', '2', `${m.away.name} to win`))} ariaLabel={`${m.away.name} to win at ${fmtOdds(m.odds['1x2']?.['2'] ?? 0)}`} />
          </div>
        )}
      </div>
      {onWatch && round.status !== 'finished' && (
        <button
          type="button"
          onClick={onWatch}
          aria-label={`Watch ${m.home.name} v ${m.away.name}`}
          className={`ml-9 mt-1.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-black ${round.status === 'live' ? 'bg-red-600 text-white' : 'bg-navy-900 text-white'}`}
        >
          <span aria-hidden>▶</span> {round.status === 'live' ? 'Watch live' : 'Watch'}
        </button>
      )}
      {round.status !== 'upcoming' && recent.length > 0 && (
        <p className="mt-1 flex flex-wrap gap-x-2 pl-9 text-[11px] text-muted">
          {recent.map((e, i) => (
            <span key={i}>
              {ICON[e.type]} {e.minute}&apos; {e.side === 'home' ? m.home.short : m.away.short}
            </span>
          ))}
        </p>
      )}
      {round.status === 'upcoming' && onMore && (
        <div className="mt-1.5 flex items-center gap-2 pl-9">
          <span className="text-[11px] text-muted">
            O2.5 {fmtOdds(m.odds['ou2.5']?.over ?? 0)} · GG {fmtOdds(m.odds.btts?.yes ?? 0)}
          </span>
          <button type="button" onClick={onMore} className="ml-auto text-xs font-bold text-brand-600 hover:underline">
            All markets ›
          </button>
        </div>
      )}
    </li>
  );
}

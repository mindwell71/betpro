'use client';

import { useEffect, useState } from 'react';
import { formatKickoff } from '@/lib/time';

/** Renders the kickoff in the viewer's own time zone (UTC on the server, then corrected in the browser). */
export function KickoffTime({ iso, className }: { iso: string; className?: string }) {
  const [label, setLabel] = useState(() => formatKickoff(iso, new Date(), 'UTC'));
  useEffect(() => setLabel(formatKickoff(iso)), [iso]);
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {label}
    </time>
  );
}

/** Desktop match table: the time on top ("09:45"), the day under it ("Tue, 8 Dec"), in the viewer's time zone. */
export function KickoffStack({ iso }: { iso: string }) {
  const fmt = (tz?: string) => {
    const d = new Date(iso);
    return {
      time: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }),
      day: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz }),
    };
  };
  const [v, setV] = useState(() => fmt('UTC'));
  useEffect(() => setV(fmt()), [iso]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <time dateTime={iso} className="block leading-tight" suppressHydrationWarning>
      <span className="block text-[15px] font-bold tabular-nums">{v.time}</span>
      <span className="block text-xs text-muted">{v.day}</span>
    </time>
  );
}

/** Just the kick-off time ("22:00") in the viewer's time zone. */
export function KickoffClock({ iso, className }: { iso: string; className?: string }) {
  const fmt = (tz?: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
  const [v, setV] = useState(() => fmt('UTC'));
  useEffect(() => setV(fmt()), [iso]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {v}
    </time>
  );
}

/** Day heading for the phone match list ("Thu 17 Dec"), or "Live now" for live matches. */
export function DayHeading({ iso, live }: { iso: string; live?: boolean }) {
  const fmt = (tz?: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz }).replace(',', '');
  const [v, setV] = useState(() => fmt('UTC'));
  useEffect(() => setV(fmt()), [iso]); // eslint-disable-line react-hooks/exhaustive-deps
  return <span suppressHydrationWarning>{live ? 'Live now' : v}</span>;
}

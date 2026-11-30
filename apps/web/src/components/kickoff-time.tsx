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

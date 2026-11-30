'use client';

import { useEffect, useState } from 'react';

/** Shows a timestamp in the admin's own time zone. */
export function LocalTime({ iso }: { iso: string }) {
  const fmt = (tz?: string) =>
    new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(iso));
  const [label, setLabel] = useState(() => `${fmt('UTC')} UTC`);
  useEffect(() => setLabel(fmt()), [iso]); // eslint-disable-line react-hooks/exhaustive-deps
  return <time dateTime={iso} suppressHydrationWarning>{label}</time>;
}

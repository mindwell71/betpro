/** "Today · 20:00", "Tomorrow · 20:00" or "Sat 6 Dec · 20:00" in the given time zone. */
export function formatKickoff(iso: string, now: Date = new Date(), timeZone?: string, locale = 'en-GB'): string {
  const date = new Date(iso);
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(date);
  const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getTime() + 86_400_000));
  const day = dayKey(date);
  if (day === today) return `Today · ${time}`;
  if (day === tomorrow) return `Tomorrow · ${time}`;
  const label = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone }).format(date);
  return `${label} · ${time}`;
}

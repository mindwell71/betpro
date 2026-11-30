/**
 * Reporting periods ("Today", "This month", custom dates…) turned into exact UTC ranges for a
 * given time zone, so "today" means today in Harare (or wherever the business reports from).
 */
export const PERIOD_PRESETS = ['today', 'yesterday', 'this_month', 'this_year', 'all_time', 'custom'] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  yesterday: 'Yesterday',
  today: 'Today',
  this_month: 'This month',
  this_year: 'This year',
  all_time: 'All time',
  custom: 'Custom',
};

export interface ResolvedPeriod {
  preset: PeriodPreset;
  /** Inclusive start, or null for "all time". */
  from: Date | null;
  /** Exclusive end, or null for "until now". */
  to: Date | null;
  /** Local dates (YYYY-MM-DD) for display; `toDate` is inclusive. */
  fromDate: string | null;
  toDate: string | null;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_CUSTOM_DAYS = 3700;

function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute'), s: get('second') };
}

/** Minutes the zone is ahead of UTC at this instant (Harare: +120). */
function offsetMinutes(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/** The UTC instant of local midnight at the start of y-m-d in the zone (handles DST). */
export function zonedMidnight(y: number, m: number, d: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - offsetMinutes(new Date(guess), timeZone) * 60000;
  const again = guess - offsetMinutes(new Date(t), timeZone) * 60000;
  if (again !== t) t = again;
  return new Date(t);
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function addDays(y: number, m: number, d: number, days: number) {
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseDate(v: string | undefined) {
  const m = v ? DATE_RE.exec(v) : null;
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

export class PeriodError extends Error {}

export function resolvePeriod(
  input: { preset: PeriodPreset; from?: string; to?: string },
  timeZone: string,
  now: Date = new Date(),
): ResolvedPeriod {
  const t = zonedParts(now, timeZone);
  const today = { y: t.y, m: t.m, d: t.d };
  const range = (a: { y: number; m: number; d: number }, bInclusive: { y: number; m: number; d: number }): ResolvedPeriod => {
    const end = addDays(bInclusive.y, bInclusive.m, bInclusive.d, 1);
    return {
      preset: input.preset,
      from: zonedMidnight(a.y, a.m, a.d, timeZone),
      to: zonedMidnight(end.y, end.m, end.d, timeZone),
      fromDate: ymd(a.y, a.m, a.d),
      toDate: ymd(bInclusive.y, bInclusive.m, bInclusive.d),
    };
  };

  switch (input.preset) {
    case 'today':
      return range(today, today);
    case 'yesterday': {
      const y = addDays(today.y, today.m, today.d, -1);
      return range(y, y);
    }
    case 'this_month':
      return range({ y: today.y, m: today.m, d: 1 }, today);
    case 'this_year':
      return range({ y: today.y, m: 1, d: 1 }, today);
    case 'all_time':
      return { preset: 'all_time', from: null, to: null, fromDate: null, toDate: null };
    case 'custom': {
      const a = parseDate(input.from);
      const b = parseDate(input.to);
      if (!a || !b) throw new PeriodError('Choose a start and end date');
      const days = (Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000;
      if (days < 0) throw new PeriodError('The start date must be before the end date');
      if (days > MAX_CUSTOM_DAYS) throw new PeriodError('Choose a shorter date range');
      return range(a, b);
    }
  }
}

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

/* ---------------- completed periods (for promotions run after a period ends) ---------------- */

export interface CompletedPeriod {
  from: Date;
  to: Date;
  /** Stable id of the period, e.g. "2026-11-30" (day), "2026-11-23" (week starting Monday). */
  key: string;
}

function localToday(now: Date, timeZone: string) {
  const p = zonedParts(now, timeZone);
  const weekday = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); // 0 = Sunday
  return { y: p.y, m: p.m, d: p.d, weekday };
}

function dayRange(day: { y: number; m: number; d: number }, days: number, timeZone: string): CompletedPeriod {
  const end = addDays(day.y, day.m, day.d, days);
  return { from: zonedMidnight(day.y, day.m, day.d, timeZone), to: zonedMidnight(end.y, end.m, end.d, timeZone), key: ymd(day.y, day.m, day.d) };
}

/** Yesterday (local time). */
export function lastCompletedDay(timeZone: string, now: Date = new Date()): CompletedPeriod {
  const t = localToday(now, timeZone);
  return dayRange(addDays(t.y, t.m, t.d, -1), 1, timeZone);
}

/** The most recent full Monday–Sunday week (local time). */
export function lastCompletedWeek(timeZone: string, now: Date = new Date()): CompletedPeriod {
  const t = localToday(now, timeZone);
  const thisMonday = addDays(t.y, t.m, t.d, -((t.weekday + 6) % 7));
  return dayRange(addDays(thisMonday.y, thisMonday.m, thisMonday.d, -7), 7, timeZone);
}

/** The most recent Friday that has fully ended (local time). */
export function lastCompletedFriday(timeZone: string, now: Date = new Date()): CompletedPeriod {
  const t = localToday(now, timeZone);
  const back = (t.weekday - 5 + 7) % 7 || 7;
  return dayRange(addDays(t.y, t.m, t.d, -back), 1, timeZone);
}

/** Key of the day or Monday–Sunday week "now" falls in (local time), e.g. "2026-12-09". */
export function currentPeriodKey(timeZone: string, period: 'day' | 'week', now: Date = new Date()): string {
  const t = localToday(now, timeZone);
  if (period === 'day') return ymd(t.y, t.m, t.d);
  const monday = addDays(t.y, t.m, t.d, -((t.weekday + 6) % 7));
  return ymd(monday.y, monday.m, monday.d);
}

/** Agent commission is released weekly on this local day and hour (Wednesday 12:00). */
export const AGENT_RELEASE = { weekday: 3, hour: 12 } as const;

/**
 * The most recent weekly release at or before `now`, and the next one after it (local time).
 * Commission earned before `last` can be withdrawn; anything newer stays locked until `next`.
 */
export function agentReleaseTimes(timeZone: string, now: Date = new Date()): { last: Date; next: Date } {
  return weeklyReleaseTimes(timeZone, AGENT_RELEASE, now);
}

/** Workers' locked salary is released weekly on this local day and hour (Monday 08:00). */
export const WORKER_RELEASE = { weekday: 1, hour: 8 } as const;
export function workerReleaseTimes(timeZone: string, now: Date = new Date()): { last: Date; next: Date } {
  return weeklyReleaseTimes(timeZone, WORKER_RELEASE, now);
}

/** The most recent weekly moment (local day and hour) at or before `now`, and the next one. */
export function weeklyReleaseTimes(timeZone: string, at: { weekday: number; hour: number }, now: Date = new Date()): { last: Date; next: Date } {
  const t = localToday(now, timeZone);
  const back = (t.weekday - at.weekday + 7) % 7;
  const moment = (daysBack: number) => {
    const d = addDays(t.y, t.m, t.d, -daysBack);
    return new Date(zonedMidnight(d.y, d.m, d.d, timeZone).getTime() + at.hour * 3_600_000);
  };
  let last = moment(back);
  if (last > now) last = moment(back + 7);
  const n = addDays(...(ymdParts(last, timeZone)), 7);
  const next = new Date(zonedMidnight(n.y, n.m, n.d, timeZone).getTime() + at.hour * 3_600_000);
  return { last, next };
}

/** "2026-12" for the local month of `now`. */
export function monthKey(timeZone: string, now: Date = new Date()): string {
  const t = localToday(now, timeZone);
  return `${t.y}-${String(t.m).padStart(2, '0')}`;
}
/** Start (inclusive) and end (exclusive) of a "YYYY-MM" month in the time zone. */
export function monthBounds(timeZone: string, key: string): { from: Date; to: Date } {
  const [y, m] = key.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return { from: zonedMidnight(y, m, 1, timeZone), to: zonedMidnight(ny, nm, 1, timeZone) };
}
/** The month before a "YYYY-MM" month. */
export function previousMonthKey(key: string): string {
  const [y, m] = key.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

function ymdParts(d: Date, timeZone: string): [number, number, number] {
  const p = zonedParts(d, timeZone);
  return [p.y, p.m, p.d];
}

const ICONS: Record<string, string> = {
  football: '⚽',
  basketball: '🏀',
  tennis: '🎾',
  hockey: '🏒',
  volleyball: '🏐',
  cricket: '🏏',
  rugby: '🏉',
  baseball: '⚾',
  esports: '🎮',
};

export function sportEmoji(icon: string): string {
  return ICONS[icon] ?? '🏆';
}

/** Two-letter initials used when a team has no logo. */
export function teamInitials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** Deterministic hue for a team badge so each team keeps the same colour. */
export function teamHue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) % 360;
  return h;
}

export const HOME_TABS = [
  { key: 'live', label: 'Live' },
  { key: 'top', label: 'Top Events' },
  { key: 'leagues', label: 'Leagues' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'countries', label: 'Countries' },
] as const;

export type HomeTab = (typeof HOME_TABS)[number]['key'];

export function parseHomeTab(value: unknown): HomeTab {
  return HOME_TABS.some((t) => t.key === value) ? (value as HomeTab) : 'upcoming';
}

export type MatchSort = 'time' | 'league';

/** Filters under the match tabs, read from the address (?sport=&day=&sort=). Anything unknown is ignored. */
export function parseMatchFilters(q: Record<string, string | string[] | undefined>, sportSlugs: string[]) {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const sport = one(q.sport);
  const day = Number(one(q.day));
  return {
    sport: sport && sportSlugs.includes(sport) ? sport : undefined,
    day: Number.isInteger(day) && day >= 0 && day <= 6 && one(q.day) !== '' ? day : undefined,
    sort: (one(q.sort) === 'league' ? 'league' : 'time') as MatchSort,
  };
}

/** "Today", "Tomorrow", then weekday and date for the next 5 days, Zimbabwe time. */
export function dayOptions(now = Date.now()): { value: number; label: string }[] {
  const cat = new Date(now + 2 * 3_600_000);
  return Array.from({ length: 7 }, (_, i) => {
    if (i === 0) return { value: 0, label: 'Today' };
    if (i === 1) return { value: 1, label: 'Tomorrow' };
    const d = new Date(Date.UTC(cat.getUTCFullYear(), cat.getUTCMonth(), cat.getUTCDate() + i));
    return { value: i, label: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }) };
  });
}

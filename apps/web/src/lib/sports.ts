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
  { key: 'top', label: 'Top' },
  { key: 'leagues', label: 'Leagues' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'countries', label: 'Countries' },
] as const;

export type HomeTab = (typeof HOME_TABS)[number]['key'];

export function parseHomeTab(value: unknown): HomeTab {
  return HOME_TABS.some((t) => t.key === value) ? (value as HomeTab) : 'upcoming';
}

/** Live match information shown on the match page (stored from API-Football, shared by every visitor). */

export type MatchEventType = 'goal' | 'own_goal' | 'penalty' | 'missed_penalty' | 'yellow' | 'red' | 'sub' | 'var';

export interface MatchEventItem {
  minute: number;
  extra?: number;
  side: 'home' | 'away';
  type: MatchEventType;
  player?: string;
  /** Assist for a goal; the player coming off for a substitution. */
  assist?: string;
  detail?: string;
}

export interface MatchStat {
  type: string;
  home: string;
  away: string;
}

export interface StandingRow {
  rank: number;
  /** Provider team id. */
  teamId: string;
  team: string;
  logo?: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
  form?: string;
}

/** One earlier meeting of the two teams. */
export interface HeadToHeadItem {
  /** ISO date of the match. */
  date: string;
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
  league?: string;
}

/** One of a team's latest results (from matches we already have: no extra request). */
export interface FormItem {
  date: string;
  opponent: string;
  /** Played at home (H) or away (A). */
  venue: 'H' | 'A';
  goalsFor: number;
  goalsAgainst: number;
  result: 'W' | 'D' | 'L';
}

export interface StandingGroup {
  name: string;
  rows: StandingRow[];
}

/** Statistics shown on the match page, in this order (others are left out). */
export const MATCH_STAT_ORDER = [
  'Ball Possession',
  'Total Shots',
  'Shots on Goal',
  'Corner Kicks',
  'Fouls',
  'Yellow Cards',
  'Red Cards',
  'Offsides',
  'Goalkeeper Saves',
  'expected_goals',
];

export const MATCH_STAT_LABEL: Record<string, string> = {
  'Ball Possession': 'Possession',
  'Total Shots': 'Shots',
  'Shots on Goal': 'Shots on target',
  'Corner Kicks': 'Corners',
  Fouls: 'Fouls',
  'Yellow Cards': 'Yellow cards',
  'Red Cards': 'Red cards',
  Offsides: 'Offsides',
  'Goalkeeper Saves': 'Saves',
  expected_goals: 'Expected goals (xG)',
};

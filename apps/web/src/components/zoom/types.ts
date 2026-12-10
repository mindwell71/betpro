export type Odds = Record<string, Record<string, number>>;

export interface ZoomTeam {
  id: number;
  name: string;
  short: string;
}

export interface ZoomEventView {
  minute: number;
  type: 'goal' | 'yellow' | 'red';
  side: 'home' | 'away';
}

export interface ZoomMatchView {
  id: number;
  roundId: number;
  home: ZoomTeam;
  away: ZoomTeam;
  status: 'upcoming' | 'live' | 'finished';
  minute: number;
  score: { home: number; away: number } | null;
  halfTime: { home: number; away: number } | null;
  events: ZoomEventView[];
  odds: Odds;
  seedHash: string;
  seed: string | null;
}

export interface ZoomRoundView {
  id: number;
  league: { id: number; slug: string; name: string };
  season: number;
  round: number;
  kickoffAt: string;
  endsAt: string;
  status: 'upcoming' | 'live' | 'finished';
  minute: number;
  phase?: 'first' | 'halftime' | 'second' | null;
  halftimeSeconds?: number;
  bettingOpen: boolean;
  matches: ZoomMatchView[];
}

export type ZoomProduct = 'zoom' | 'virtual';

export interface ZoomOverview {
  serverTime: string;
  product?: ZoomProduct;
  enabled: boolean;
  leagues: { id: number; slug: string; name: string; country: string; active: boolean }[];
  live: ZoomRoundView[];
  upcoming: ZoomRoundView[];
  results: ZoomRoundView[];
}

export interface ZoomTableRow {
  position: number;
  team: ZoomTeam;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  form: string[];
}

export interface ZoomLeagueView {
  league: { id: number; slug: string; name: string; country: string };
  season: number;
  table: ZoomTableRow[];
  current: ZoomRoundView[];
  results: ZoomRoundView[];
}

export interface SlipLeg {
  matchId: number;
  roundId: number;
  kickoffAt: string;
  market: string;
  pick: string;
  odds: number;
  matchLabel: string;
  pickLabel: string;
}

export interface ZoomBetView {
  id: number;
  stakeCents: number;
  totalOdds: number;
  potentialPayoutCents: number;
  payoutCents: number | null;
  status: 'open' | 'won' | 'lost';
  placedAt: string;
  legs: { matchId: number; league?: string; round: number; kickoffAt: string; home?: string; away?: string; market: string; pick: string; odds: number; won: boolean | null; score: string | null }[];
}

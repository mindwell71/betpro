/**
 * Zoom Football: virtual football leagues that play around the clock.
 *
 * This file holds the pure maths shared by the server and the website: the five leagues and their
 * teams, the season fixtures, the expected goals of a match, the odds of every market (computed
 * from the teams' ratings only, never from the result), the match simulation (driven by a random
 * number source the server supplies from a secret seed) and how each bet is settled.
 */

export interface ZoomTeamSeed {
  name: string;
  /** Up to 3 letters for the badge and small screens. */
  short: string;
  /** 50 (weakest) to 95 (strongest). */
  rating: number;
}

export interface ZoomLeagueSeed {
  slug: string;
  name: string;
  country: string;
  teams: ZoomTeamSeed[];
}

const t = (name: string, short: string, rating: number): ZoomTeamSeed => ({ name, short, rating });

/** Five leagues of exactly 20 teams. Staff can rename teams and change ratings in the admin panel. */
export const ZOOM_LEAGUES: ZoomLeagueSeed[] = [
  {
    slug: 'premier-league',
    name: 'English Premier League',
    country: 'England',
    teams: [
      t('Arsenal', 'ARS', 89), t('Aston Villa', 'AVL', 80), t('Bournemouth', 'BOU', 74), t('Brentford', 'BRE', 73),
      t('Brighton', 'BHA', 76), t('Burnley', 'BUR', 63), t('Chelsea', 'CHE', 84), t('Crystal Palace', 'CRY', 75),
      t('Everton', 'EVE', 71), t('Fulham', 'FUL', 72), t('Leeds United', 'LEE', 65), t('Liverpool', 'LIV', 90),
      t('Manchester City', 'MCI', 90), t('Manchester United', 'MUN', 78), t('Newcastle United', 'NEW', 82),
      t('Nottingham Forest', 'NFO', 74), t('Sunderland', 'SUN', 64), t('Tottenham Hotspur', 'TOT', 78),
      t('West Ham United', 'WHU', 71), t('Wolverhampton', 'WOL', 68),
    ],
  },
  {
    slug: 'la-liga',
    name: 'Spanish La Liga',
    country: 'Spain',
    teams: [
      t('Alavés', 'ALA', 66), t('Athletic Club', 'ATH', 79), t('Atlético Madrid', 'ATM', 85), t('Barcelona', 'BAR', 91),
      t('Celta Vigo', 'CEL', 71), t('Elche', 'ELC', 63), t('Espanyol', 'ESP', 66), t('Getafe', 'GET', 67),
      t('Girona', 'GIR', 70), t('Levante', 'LEV', 62), t('Mallorca', 'MLL', 68), t('Osasuna', 'OSA', 69),
      t('Rayo Vallecano', 'RAY', 69), t('Real Betis', 'BET', 76), t('Real Madrid', 'RMA', 91), t('Real Oviedo', 'OVI', 61),
      t('Real Sociedad', 'RSO', 74), t('Sevilla', 'SEV', 70), t('Valencia', 'VAL', 69), t('Villarreal', 'VIL', 79),
    ],
  },
  {
    slug: 'serie-a',
    name: 'Italian Serie A',
    country: 'Italy',
    teams: [
      t('Atalanta', 'ATA', 82), t('Bologna', 'BOL', 77), t('Cagliari', 'CAG', 65), t('Como', 'COM', 72),
      t('Cremonese', 'CRE', 62), t('Fiorentina', 'FIO', 74), t('Genoa', 'GEN', 66), t('Hellas Verona', 'VER', 63),
      t('Inter', 'INT', 89), t('Juventus', 'JUV', 84), t('Lazio', 'LAZ', 77), t('Lecce', 'LEC', 62),
      t('AC Milan', 'MIL', 83), t('Napoli', 'NAP', 87), t('Parma', 'PAR', 64), t('Pisa', 'PIS', 61),
      t('Roma', 'ROM', 81), t('Sassuolo', 'SAS', 66), t('Torino', 'TOR', 69), t('Udinese', 'UDI', 67),
    ],
  },
  {
    slug: 'bundesliga',
    name: 'German Bundesliga',
    country: 'Germany',
    teams: [
      t('Augsburg', 'AUG', 68), t('Bayer Leverkusen', 'B04', 84), t('Bayern Munich', 'BAY', 92), t('Borussia Dortmund', 'BVB', 85),
      t('Borussia Mönchengladbach', 'BMG', 71), t('Eintracht Frankfurt', 'SGE', 79), t('Freiburg', 'SCF', 74),
      t('Hamburger SV', 'HSV', 65), t('Heidenheim', 'HDH', 63), t('Hoffenheim', 'TSG', 72), t('1. FC Köln', 'KOE', 65),
      t('Mainz 05', 'M05', 71), t('RB Leipzig', 'RBL', 82), t('St. Pauli', 'STP', 64), t('Stuttgart', 'VFB', 79),
      t('Union Berlin', 'FCU', 69), t('Werder Bremen', 'SVW', 70), t('Wolfsburg', 'WOB', 70),
      t('Holstein Kiel', 'KSV', 60), t('VfL Bochum', 'BOC', 61),
    ],
  },
  {
    slug: 'ligue-1',
    name: 'French Ligue 1',
    country: 'France',
    teams: [
      t('Angers', 'ANG', 63), t('Auxerre', 'AUX', 64), t('Brest', 'BRE', 69), t('Le Havre', 'HAC', 62),
      t('Lens', 'RCL', 75), t('Lille', 'LIL', 78), t('Lorient', 'LOR', 63), t('Lyon', 'OL', 78),
      t('Marseille', 'OM', 81), t('Metz', 'MET', 61), t('Monaco', 'MON', 80), t('Nantes', 'NAN', 65),
      t('Nice', 'NIC', 74), t('Paris FC', 'PFC', 65), t('Paris Saint-Germain', 'PSG', 91), t('Rennes', 'REN', 72),
      t('Strasbourg', 'STR', 73), t('Toulouse', 'TFC', 69), t('Montpellier', 'MHS', 61), t('Saint-Étienne', 'ASSE', 62),
    ],
  },
];

export const ZOOM_TEAMS_PER_LEAGUE = 20;
export const ZOOM_ROUNDS = (ZOOM_TEAMS_PER_LEAGUE - 1) * 2; // 38

/* ---------------- fixtures ---------------- */

/**
 * A double round-robin season for `n` teams (n even): 2 × (n − 1) rounds, every team plays every
 * other team once at home and once away. The first half follows Berger tables (the last team is
 * fixed, the others rotate; home and away alternate). The second half repeats those rounds with
 * home and away swapped, starting from its second round, so no team ever has more than two home
 * or two away games in a row. Returns, per round, pairs of team indexes [home, away].
 */
export function seasonFixtures(n = ZOOM_TEAMS_PER_LEAGUE): [number, number][][] {
  if (n % 2 !== 0 || n < 2) throw new Error('Need an even number of teams');
  const m = n - 1;
  const first: [number, number][][] = [];
  for (let r = 0; r < m; r++) {
    const round: [number, number][] = [r % 2 === 0 ? [r, m] : [m, r]];
    for (let k = 1; k < n / 2; k++) {
      const a = (r + k) % m;
      const b = (r - k + m) % m;
      round.push(k % 2 === 1 ? [a, b] : [b, a]);
    }
    first.push(round);
  }
  const mirrored = first.map((round) => round.map(([h, a]) => [a, h] as [number, number]));
  return [...first, ...mirrored.slice(1), mirrored[0]!];
}

/* ---------------- expected goals and probabilities ---------------- */

/** Share of goals scored in the first half. */
export const FIRST_HALF_SHARE = 0.45;

/** Expected goals of each side, from the teams' ratings (home side gets a small advantage). */
export function expectedGoals(homeRating: number, awayRating: number): { home: number; away: number } {
  const diff = (homeRating - awayRating) / 10;
  const clamp = (x: number) => Math.min(4, Math.max(0.2, x));
  return { home: clamp(1.45 * Math.exp(0.2 * diff)), away: clamp(1.12 * Math.exp(-0.2 * diff)) };
}

const MAX_GOALS = 10;

function poisson(lambda: number, max = MAX_GOALS): number[] {
  const p = [Math.exp(-lambda)];
  for (let k = 1; k <= max; k++) p.push((p[k - 1]! * lambda) / k);
  // Everything above max is folded into max, so each row sums to 1.
  const sum = p.reduce((a, b) => a + b, 0);
  p[max]! += 1 - sum;
  return p;
}

/** P(home = i, away = j) for i, j in 0..10. */
export function scoreMatrix(home: number, away: number): number[][] {
  const ph = poisson(home);
  const pa = poisson(away);
  return ph.map((x) => pa.map((y) => x * y));
}

/* ---------------- markets ---------------- */

export interface ZoomResult {
  homeGoals: number;
  awayGoals: number;
  htHome: number;
  htAway: number;
  /** Who scored first ('none' for 0-0). */
  firstGoal: 'home' | 'away' | 'none';
}

const CORRECT_SCORES = ['0-0', '1-0', '0-1', '1-1', '2-0', '0-2', '2-1', '1-2', '2-2', '3-0', '0-3', '3-1', '1-3', '3-2', '2-3', '3-3', '4-0', '0-4', '4-1', '1-4', '4-2', '2-4', '4-3', '3-4', '4-4'];
const OU_LINES = ['0.5', '1.5', '2.5', '3.5', '4.5', '5.5'];

/** Every market a player can bet on, with its picks, in display order. */
export const ZOOM_MARKETS: { key: string; name: string; picks: { key: string; label: string }[] }[] = [
  { key: '1x2', name: 'Full time result (1X2)', picks: [{ key: '1', label: 'Home' }, { key: 'X', label: 'Draw' }, { key: '2', label: 'Away' }] },
  { key: 'dc', name: 'Double chance', picks: [{ key: '1X', label: 'Home or draw' }, { key: '12', label: 'Home or away' }, { key: 'X2', label: 'Draw or away' }] },
  ...OU_LINES.map((l) => ({ key: `ou${l}`, name: `Total goals over/under ${l}`, picks: [{ key: 'over', label: `Over ${l}` }, { key: 'under', label: `Under ${l}` }] })),
  { key: 'btts', name: 'Both teams to score', picks: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }] },
  { key: 'ht', name: 'Half time result', picks: [{ key: '1', label: 'Home' }, { key: 'X', label: 'Draw' }, { key: '2', label: 'Away' }] },
  {
    key: 'htft',
    name: 'Half time / full time',
    picks: ['1', 'X', '2'].flatMap((a) => ['1', 'X', '2'].map((b) => ({ key: `${a}/${b}`, label: `${a}/${b}` }))),
  },
  { key: 'first', name: 'First team to score', picks: [{ key: 'home', label: 'Home' }, { key: 'none', label: 'No goal' }, { key: 'away', label: 'Away' }] },
  { key: 'cs', name: 'Correct score', picks: [...CORRECT_SCORES.map((s) => ({ key: s, label: s })), { key: 'other', label: 'Any other' }] },
  { key: 'tg', name: 'Exact total goals', picks: ['0', '1', '2', '3', '4', '5', '6+'].map((k) => ({ key: k, label: k === '6+' ? '6 or more' : k })) },
  { key: 'oe', name: 'Total goals odd/even', picks: [{ key: 'odd', label: 'Odd' }, { key: 'even', label: 'Even' }] },
  { key: 'hg', name: 'Home team goals over/under 1.5', picks: [{ key: 'over', label: 'Over 1.5' }, { key: 'under', label: 'Under 1.5' }] },
  { key: 'ag', name: 'Away team goals over/under 1.5', picks: [{ key: 'over', label: 'Over 1.5' }, { key: 'under', label: 'Under 1.5' }] },
  { key: 'wtn', name: 'Win to nil', picks: [{ key: 'home', label: 'Home' }, { key: 'away', label: 'Away' }] },
];

const MARKET_BY_KEY = new Map(ZOOM_MARKETS.map((m) => [m.key, m]));
export const zoomMarket = (key: string) => MARKET_BY_KEY.get(key);
export const isZoomPick = (market: string, pick: string) => Boolean(MARKET_BY_KEY.get(market)?.picks.some((p) => p.key === pick));

const res1x2 = (h: number, a: number) => (h > a ? '1' : h === a ? 'X' : '2');

/** Whether a pick wins for a finished match. Every Zoom market is won or lost (no voids). */
export function zoomPickWins(market: string, pick: string, r: ZoomResult): boolean {
  const total = r.homeGoals + r.awayGoals;
  const ft = res1x2(r.homeGoals, r.awayGoals);
  const ht = res1x2(r.htHome, r.htAway);
  if (market === '1x2') return pick === ft;
  if (market === 'dc') return pick.includes(ft);
  if (market.startsWith('ou')) {
    const line = Number(market.slice(2));
    return pick === 'over' ? total > line : total < line;
  }
  if (market === 'btts') return (pick === 'yes') === (r.homeGoals > 0 && r.awayGoals > 0);
  if (market === 'ht') return pick === ht;
  if (market === 'htft') return pick === `${ht}/${ft}`;
  if (market === 'first') return pick === r.firstGoal;
  if (market === 'cs') {
    const s = `${r.homeGoals}-${r.awayGoals}`;
    return pick === 'other' ? !CORRECT_SCORES.includes(s) : pick === s;
  }
  if (market === 'tg') return pick === '6+' ? total >= 6 : Number(pick) === total;
  if (market === 'oe') return (pick === 'odd') === (total % 2 === 1);
  if (market === 'hg') return pick === 'over' ? r.homeGoals > 1.5 : r.homeGoals < 1.5;
  if (market === 'ag') return pick === 'over' ? r.awayGoals > 1.5 : r.awayGoals < 1.5;
  if (market === 'wtn') return pick === 'home' ? r.homeGoals > 0 && r.awayGoals === 0 : r.awayGoals > 0 && r.homeGoals === 0;
  return false;
}

/** True probability of each pick, from the expected goals (no margin). */
export function zoomProbabilities(home: number, away: number): Record<string, Record<string, number>> {
  const ft = scoreMatrix(home, away);
  const h1 = scoreMatrix(home * FIRST_HALF_SHARE, away * FIRST_HALF_SHARE);
  const h2 = scoreMatrix(home * (1 - FIRST_HALF_SHARE), away * (1 - FIRST_HALF_SHARE));
  const pNoGoal = Math.exp(-(home + away));
  const firstHome = (home / (home + away)) * (1 - pNoGoal);
  const out: Record<string, Record<string, number>> = {};
  const add = (m: string, k: string, p: number) => ((out[m] ??= {})[k] = (out[m]![k] ?? 0) + p);
  for (const m of ZOOM_MARKETS) for (const p of m.picks) add(m.key, p.key, 0);
  // Full-time markets: sum over every score.
  for (let i = 0; i <= MAX_GOALS; i++) {
    for (let j = 0; j <= MAX_GOALS; j++) {
      const p = ft[i]![j]!;
      if (p === 0) continue;
      const r: ZoomResult = { homeGoals: i, awayGoals: j, htHome: 0, htAway: 0, firstGoal: 'none' };
      for (const m of ZOOM_MARKETS) {
        if (m.key === 'ht' || m.key === 'htft' || m.key === 'first') continue;
        for (const pk of m.picks) if (zoomPickWins(m.key, pk.key, r)) add(m.key, pk.key, p);
      }
    }
  }
  // Half-time and half-time/full-time: the two halves are independent.
  for (let a = 0; a <= MAX_GOALS; a++) {
    for (let b = 0; b <= MAX_GOALS; b++) {
      const p1 = h1[a]![b]!;
      if (p1 < 1e-12) continue;
      const ht = res1x2(a, b);
      add('ht', ht, p1);
      for (let c = 0; c <= MAX_GOALS - a; c++) {
        for (let d = 0; d <= MAX_GOALS - b; d++) {
          const p2 = h2[c]![d]!;
          if (p2 < 1e-12) continue;
          add('htft', `${ht}/${res1x2(a + c, b + d)}`, p1 * p2);
        }
      }
    }
  }
  out.first = { home: firstHome, none: pNoGoal, away: 1 - pNoGoal - firstHome };
  return out;
}

/** Odds × 1000 for every pick: fair price with the house margin, between 1.01 and 500. */
export function zoomOdds(home: number, away: number, marginBp: number): Record<string, Record<string, number>> {
  const probs = zoomProbabilities(home, away);
  const out: Record<string, Record<string, number>> = {};
  for (const [m, picks] of Object.entries(probs)) {
    out[m] = {};
    for (const [k, p] of Object.entries(picks)) {
      const raw = p > 0 ? 1 / (p * (1 + marginBp / 10_000)) : 500;
      // Rounded down to 2 decimals, so the house edge is never below the margin.
      out[m]![k] = Math.min(500_000, Math.max(1010, Math.floor(raw * 100) * 10));
    }
  }
  return out;
}

/* ---------------- the match itself ---------------- */

export interface ZoomEvent {
  minute: number;
  type: 'goal' | 'yellow' | 'red';
  side: 'home' | 'away';
}

export interface ZoomSimulation extends ZoomResult {
  events: ZoomEvent[];
}

/** Knuth's method: a Poisson count from uniform random numbers. */
function poissonDraw(lambda: number, rand: () => number) {
  const l = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rand();
  } while (p > l && k < 30);
  return k - 1;
}

/**
 * Plays a full 90 minutes. `rand` must return independent numbers in [0, 1) (the server derives
 * them from the match's secret seed, so the same seed always gives the same match). Goals follow
 * the expected goals, so results match the odds; 45% of goals fall in the first half.
 */
export function simulateZoomMatch(home: number, away: number, rand: () => number): ZoomSimulation {
  const events: ZoomEvent[] = [];
  const minuteIn = (firstHalf: boolean) => (firstHalf ? 1 + Math.floor(rand() * 45) : 46 + Math.floor(rand() * 45));
  for (const [side, lambda] of [['home', home], ['away', away]] as const) {
    const goals = poissonDraw(lambda, rand);
    for (let g = 0; g < goals; g++) events.push({ minute: minuteIn(rand() < FIRST_HALF_SHARE), type: 'goal', side });
    const yellows = poissonDraw(1.7, rand);
    for (let y = 0; y < yellows; y++) events.push({ minute: minuteIn(rand() < 0.4), type: 'yellow', side });
    if (rand() < 0.06) events.push({ minute: minuteIn(rand() < 0.35), type: 'red', side });
  }
  // Same minute: goals first, then cards; home before away.
  const order = { goal: 0, yellow: 1, red: 2 };
  events.sort((a, b) => a.minute - b.minute || order[a.type] - order[b.type] || (a.side === b.side ? 0 : a.side === 'home' ? -1 : 1));
  const goals = events.filter((e) => e.type === 'goal');
  const count = (side: 'home' | 'away', upTo = 90) => goals.filter((e) => e.side === side && e.minute <= upTo).length;
  return {
    homeGoals: count('home'),
    awayGoals: count('away'),
    htHome: count('home', 45),
    htAway: count('away', 45),
    firstGoal: goals[0]?.side ?? 'none',
    events,
  };
}

/** The score at a given minute of the match (for the live view). */
export function zoomScoreAt(events: ZoomEvent[], minute: number) {
  let home = 0;
  let away = 0;
  for (const e of events) if (e.type === 'goal' && e.minute <= minute) e.side === 'home' ? home++ : away++;
  return { home, away };
}

/* ---------------- standings ---------------- */

export interface ZoomStanding {
  teamId: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  /** Last five results, newest last: W, D or L. */
  form: string[];
}

/** League table from finished matches: points, then goal difference, goals scored, then name order. */
export function zoomTable(teamIds: number[], matches: { homeTeamId: number; awayTeamId: number; homeGoals: number; awayGoals: number }[]): ZoomStanding[] {
  const rows = new Map<number, ZoomStanding>(teamIds.map((id) => [id, { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0, points: 0, form: [] }]));
  for (const m of matches) {
    const h = rows.get(m.homeTeamId);
    const a = rows.get(m.awayTeamId);
    if (!h || !a) continue;
    h.played++;
    a.played++;
    h.goalsFor += m.homeGoals;
    h.goalsAgainst += m.awayGoals;
    a.goalsFor += m.awayGoals;
    a.goalsAgainst += m.homeGoals;
    if (m.homeGoals > m.awayGoals) {
      h.won++, a.lost++, (h.points += 3), h.form.push('W'), a.form.push('L');
    } else if (m.homeGoals < m.awayGoals) {
      a.won++, h.lost++, (a.points += 3), a.form.push('W'), h.form.push('L');
    } else {
      h.drawn++, a.drawn++, h.points++, a.points++, h.form.push('D'), a.form.push('D');
    }
  }
  const out = [...rows.values()].map((r) => ({ ...r, goalDifference: r.goalsFor - r.goalsAgainst, form: r.form.slice(-5) }));
  return out.sort((x, y) => y.points - x.points || y.goalDifference - x.goalDifference || y.goalsFor - x.goalsFor || x.teamId - y.teamId);
}

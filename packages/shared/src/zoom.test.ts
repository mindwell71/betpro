import { describe, expect, it } from 'vitest';
import {
  expectedGoals,
  seasonFixtures,
  simulateZoomMatch,
  ZOOM_LEAGUES,
  ZOOM_MARKETS,
  ZOOM_ROUNDS,
  zoomOdds,
  zoomPickWins,
  zoomProbabilities,
  zoomScoreAt,
  zoomTable,
  type ZoomResult,
} from './zoom';

/** Small seeded random source for repeatable tests. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('Zoom Football leagues', () => {
  it('five leagues of exactly 20 differently named teams', () => {
    expect(ZOOM_LEAGUES.map((l) => l.name)).toEqual(['English Premier League', 'Spanish La Liga', 'Italian Serie A', 'German Bundesliga', 'French Ligue 1']);
    for (const l of ZOOM_LEAGUES) {
      expect(l.teams).toHaveLength(20);
      expect(new Set(l.teams.map((t) => t.name)).size).toBe(20);
      for (const t of l.teams) expect(t.rating).toBeGreaterThanOrEqual(50);
    }
  });
});

describe('season fixtures', () => {
  const rounds = seasonFixtures(20);
  it('38 rounds of 10 matches; every team plays once per round', () => {
    expect(rounds).toHaveLength(ZOOM_ROUNDS);
    for (const r of rounds) {
      expect(r).toHaveLength(10);
      expect(new Set(r.flat()).size).toBe(20);
    }
  });
  it('every team plays every other team once at home and once away (38 matches each)', () => {
    const pairs = new Map<string, number>();
    const games = new Array(20).fill(0);
    const home = new Array(20).fill(0);
    for (const r of rounds) {
      for (const [h, a] of r) {
        pairs.set(`${h}-${a}`, (pairs.get(`${h}-${a}`) ?? 0) + 1);
        games[h]++;
        games[a]++;
        home[h]++;
      }
    }
    expect(pairs.size).toBe(380);
    expect([...pairs.values()].every((n) => n === 1)).toBe(true);
    expect(games.every((n) => n === 38)).toBe(true);
    expect(home.every((n) => n === 19)).toBe(true);
  });
  it('no team plays more than two home or away games in a row', () => {
    for (let team = 0; team < 20; team++) {
      const seq = rounds.map((r) => (r.some(([h]) => h === team) ? 'H' : 'A')).join('');
      expect(seq).not.toMatch(/HHH|AAA/);
    }
  });
});

describe('odds', () => {
  it('each market’s probabilities add up to 1', () => {
    const { home, away } = expectedGoals(85, 70);
    const probs = zoomProbabilities(home, away);
    for (const m of ZOOM_MARKETS) {
      const sum = Object.values(probs[m.key]!).reduce((a, b) => a + b, 0);
      // Win to nil leaves out "neither" on purpose; each double-chance result is in two picks.
      if (m.key === 'wtn') expect(sum).toBeLessThan(1);
      else if (m.key === 'dc') expect(sum).toBeCloseTo(2, 4);
      else expect(sum).toBeCloseTo(1, 4);
    }
  });
  it('the stronger team is the favourite; the house always has at least its margin', () => {
    const { home, away } = expectedGoals(90, 62);
    const odds = zoomOdds(home, away, 800);
    expect(odds['1x2']!['1']!).toBeLessThan(odds['1x2']!['2']!);
    const probs = zoomProbabilities(home, away);
    for (const m of ZOOM_MARKETS) {
      for (const p of m.picks) {
        const o = odds[m.key]![p.key]! / 1000;
        expect(o).toBeGreaterThanOrEqual(1.01);
        expect(o).toBeLessThanOrEqual(500);
        // Expected return per $1 is at most 1/(1+margin) (unless capped at the minimum or maximum odds).
        if (o > 1.01 && o < 500) expect(probs[m.key]![p.key]! * o).toBeLessThanOrEqual(1 / 1.08 + 1e-9);
      }
    }
  });
});

describe('the match simulation', () => {
  it('the same random numbers always give the same match', () => {
    expect(simulateZoomMatch(1.5, 1.1, seeded(7))).toEqual(simulateZoomMatch(1.5, 1.1, seeded(7)));
  });
  it('goals follow the expected goals and the half-time share, so results match the odds', () => {
    const rand = seeded(42);
    const n = 20_000;
    let home = 0;
    let away = 0;
    let firstHalf = 0;
    let homeWins = 0;
    for (let i = 0; i < n; i++) {
      const m = simulateZoomMatch(1.6, 1.0, rand);
      home += m.homeGoals;
      away += m.awayGoals;
      firstHalf += m.htHome + m.htAway;
      if (m.homeGoals > m.awayGoals) homeWins++;
    }
    expect(home / n).toBeCloseTo(1.6, 1);
    expect(away / n).toBeCloseTo(1.0, 1);
    expect(firstHalf / (home + away)).toBeCloseTo(0.45, 1);
    expect(homeWins / n).toBeCloseTo(zoomProbabilities(1.6, 1.0)['1x2']!['1']!, 1);
  });
  it('events are in order, inside 90 minutes, and agree with the score', () => {
    const rand = seeded(3);
    for (let i = 0; i < 500; i++) {
      const m = simulateZoomMatch(2, 1.5, rand);
      const minutes = m.events.map((e) => e.minute);
      expect([...minutes].sort((a, b) => a - b)).toEqual(minutes);
      expect(minutes.every((x) => x >= 1 && x <= 90)).toBe(true);
      expect(zoomScoreAt(m.events, 90)).toEqual({ home: m.homeGoals, away: m.awayGoals });
      expect(zoomScoreAt(m.events, 45)).toEqual({ home: m.htHome, away: m.htAway });
      expect(m.firstGoal).toBe(m.events.find((e) => e.type === 'goal')?.side ?? 'none');
    }
  });
});

describe('settlement', () => {
  const r: ZoomResult = { homeGoals: 2, awayGoals: 1, htHome: 0, htAway: 1, firstGoal: 'away' };
  it.each([
    ['1x2', '1', true], ['1x2', 'X', false], ['dc', '1X', true], ['dc', 'X2', false],
    ['ou2.5', 'over', true], ['ou3.5', 'under', true], ['ou0.5', 'under', false],
    ['btts', 'yes', true], ['ht', '2', true], ['htft', '2/1', true], ['htft', '1/1', false],
    ['first', 'away', true], ['cs', '2-1', true], ['cs', 'other', false], ['tg', '3', true],
    ['oe', 'odd', true], ['hg', 'over', true], ['ag', 'under', true], ['wtn', 'home', false],
  ])('%s %s → %s', (market, pick, won) => {
    expect(zoomPickWins(market as string, pick as string, r)).toBe(won);
  });
  it('a 5-0 is "any other" in correct score and 5 in exact goals', () => {
    const big: ZoomResult = { homeGoals: 5, awayGoals: 0, htHome: 3, htAway: 0, firstGoal: 'home' };
    expect(zoomPickWins('cs', 'other', big)).toBe(true);
    expect(zoomPickWins('tg', '5', big)).toBe(true);
    expect(zoomPickWins('wtn', 'home', big)).toBe(true);
  });
});

describe('standings', () => {
  it('3 points a win, 1 a draw; ordered by points, goal difference, goals scored', () => {
    const table = zoomTable([1, 2, 3, 4], [
      { homeTeamId: 1, awayTeamId: 2, homeGoals: 2, awayGoals: 0 },
      { homeTeamId: 3, awayTeamId: 4, homeGoals: 1, awayGoals: 1 },
      { homeTeamId: 2, awayTeamId: 3, homeGoals: 3, awayGoals: 0 },
      { homeTeamId: 4, awayTeamId: 1, homeGoals: 2, awayGoals: 2 },
    ]);
    expect(table.map((t) => t.teamId)).toEqual([1, 2, 4, 3]);
    expect(table[0]).toMatchObject({ played: 2, won: 1, drawn: 1, lost: 0, goalsFor: 4, goalsAgainst: 2, goalDifference: 2, points: 4, form: ['W', 'D'] });
  });
});

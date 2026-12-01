/**
 * COMBINED bets: two or more markets from the SAME match, priced together as one selection.
 *
 * Correlation-aware pricing:
 * 1. Remove the margin from each market's odds → the market's fair chance of each outcome.
 * 2. Fit a goal model (independent Poisson goals for each team) whose chances best match
 *    those markets: expected goals λ home and λ away.
 * 3. From the model, the chance that ALL picks win together (summing every scoreline where
 *    they all win) versus the chance if they were independent → the correlation factor.
 * 4. Combined chance = (market chances multiplied) × correlation factor, then BetProStar's
 *    COMBINED margin. The odds are never better than placing the picks as separate bets
 *    (an accumulator), and never lower than the best single pick.
 */
import { settleSelection } from './betting';

export const COMBINABLE_MARKETS = ['1x2', 'over_under_2_5', 'btts'] as const;
export type CombinableMarket = (typeof COMBINABLE_MARKETS)[number];
export const COMBINED_MIN_LEGS = 2;
export const COMBINED_MAX_LEGS = COMBINABLE_MARKETS.length;

/** Odds (decimal) of every outcome of each market available for the match. */
export interface MatchMarketOdds {
  '1x2'?: { '1': number; X: number; '2': number };
  over_under_2_5?: { Over: number; Under: number };
  btts?: { Yes: number; No: number };
}

export interface ComboLeg {
  marketKey: string;
  label: string;
  /** The pick's own decimal odds, as offered. */
  odds: number;
}

export type ComboPrice =
  | { ok: true; odds: number; legs: number; correlation: number }
  | { ok: false; reason: 'too_few' | 'too_many' | 'same_market' | 'not_combinable' | 'no_prices' | 'impossible' | 'adds_nothing'; message: string };

const MAX_GOALS = 10;

function poisson(lambda: number): number[] {
  const p: number[] = [];
  let term = Math.exp(-lambda);
  for (let k = 0; k <= MAX_GOALS; k++) {
    p.push(term);
    term = (term * lambda) / (k + 1);
  }
  return p;
}

/** Chance of every scoreline home:away (0..10 goals each) for given expected goals. */
export function scoreGrid(lh: number, la: number): number[][] {
  const ph = poisson(lh);
  const pa = poisson(la);
  return ph.map((x) => pa.map((y) => x * y));
}

/** Margin-free chances of a market's outcomes from its odds. */
function fair<T extends Record<string, number>>(odds: T): Record<keyof T, number> {
  const inv = Object.fromEntries(Object.entries(odds).map(([k, o]) => [k, 1 / o])) as Record<keyof T, number>;
  const total = Object.values(inv).reduce((a: number, b) => a + (b as number), 0);
  return Object.fromEntries(Object.entries(inv).map(([k, v]) => [k, (v as number) / total])) as Record<keyof T, number>;
}

function modelChances(grid: number[][]) {
  let home = 0;
  let draw = 0;
  let over = 0;
  let btts = 0;
  for (let h = 0; h <= MAX_GOALS; h++) {
    for (let a = 0; a <= MAX_GOALS; a++) {
      const p = grid[h]![a]!;
      if (h > a) home += p;
      else if (h === a) draw += p;
      if (h + a > 2.5) over += p;
      if (h > 0 && a > 0) btts += p;
    }
  }
  return { home, draw, away: 1 - home - draw, over, btts };
}

/** Expected goals (home, away) that best reproduce the match's market chances. */
export function fitGoalModel(m: MatchMarketOdds): { lh: number; la: number } {
  const targets: [keyof ReturnType<typeof modelChances>, number][] = [];
  if (m['1x2']) {
    const f = fair(m['1x2']);
    targets.push(['home', f['1']], ['draw', f.X], ['away', f['2']]);
  }
  if (m.over_under_2_5) targets.push(['over', fair(m.over_under_2_5).Over]);
  if (m.btts) targets.push(['btts', fair(m.btts).Yes]);
  if (targets.length === 0) return { lh: 1.35, la: 1.1 };
  const err = (lh: number, la: number) => {
    const c = modelChances(scoreGrid(lh, la));
    return targets.reduce((s, [k, t]) => s + (c[k] - t) ** 2, 0);
  };
  // Coarse grid, then two finer passes around the best point.
  let best = { lh: 1.3, la: 1.1, e: Infinity };
  for (let lh = 0.1; lh <= 4.5; lh += 0.1) for (let la = 0.1; la <= 4.5; la += 0.1) {
    const e = err(lh, la);
    if (e < best.e) best = { lh, la, e };
  }
  for (const step of [0.02, 0.004]) {
    const c = { ...best };
    for (let lh = c.lh - step * 5; lh <= c.lh + step * 5; lh += step) for (let la = c.la - step * 5; la <= c.la + step * 5; la += step) {
      if (lh <= 0.01 || la <= 0.01) continue;
      const e = err(lh, la);
      if (e < best.e) best = { lh, la, e };
    }
  }
  return { lh: best.lh, la: best.la };
}

const NAMES: Record<string, string> = { '1x2': 'Match result', over_under_2_5: 'Total goals 2.5', btts: 'Both teams to score' };

export function priceCombined(match: MatchMarketOdds, legs: ComboLeg[], marginBp: number): ComboPrice {
  if (legs.length < COMBINED_MIN_LEGS) return { ok: false, reason: 'too_few', message: 'Pick at least 2 markets for a COMBINED bet' };
  if (legs.length > COMBINED_MAX_LEGS) return { ok: false, reason: 'too_many', message: `A COMBINED bet can have at most ${COMBINED_MAX_LEGS} selections` };
  const keys = new Set<string>();
  for (const l of legs) {
    if (!(COMBINABLE_MARKETS as readonly string[]).includes(l.marketKey)) return { ok: false, reason: 'not_combinable', message: `${NAMES[l.marketKey] ?? 'This market'} can't be part of a COMBINED bet` };
    if (keys.has(l.marketKey)) return { ok: false, reason: 'same_market', message: `Only one pick per market (${NAMES[l.marketKey]})` };
    keys.add(l.marketKey);
  }
  // Each pick's fair chance from its own market.
  const pMarket: number[] = [];
  for (const l of legs) {
    const odds = match[l.marketKey as CombinableMarket] as Record<string, number> | undefined;
    if (!odds || !(l.label in odds)) return { ok: false, reason: 'no_prices', message: 'Prices for this match are not complete right now' };
    pMarket.push(fair(odds)[l.label]!);
  }

  const { lh, la } = fitGoalModel(match);
  const grid = scoreGrid(lh, la);
  let joint = 0;
  const single = legs.map(() => 0);
  for (let h = 0; h <= MAX_GOALS; h++) {
    for (let a = 0; a <= MAX_GOALS; a++) {
      const p = grid[h]![a]!;
      let all = true;
      legs.forEach((l, i) => {
        if (settleSelection(l.marketKey, l.label, h, a) === 'won') single[i]! += p;
        else all = false;
      });
      if (all) joint += p;
    }
  }
  // No scoreline makes every pick win (e.g. Draw + Over 2.5 + both teams to score: No).
  if (joint < 1e-6) return { ok: false, reason: 'impossible', message: 'These picks can never all win together' };
  // One pick already implies the others: nothing to combine.
  if (joint >= 0.995 * Math.min(...single)) return { ok: false, reason: 'adds_nothing', message: 'One of these picks already includes the other. Bet on it on its own instead' };

  const independent = single.reduce((a, b) => a * b, 1);
  const correlation = joint / independent;
  const chance = Math.min(pMarket.reduce((a, b) => a * b, 1) * correlation, Math.min(...pMarket));
  let odds = (1 - Math.min(Math.max(marginBp, 0), 5000) / 10_000) / chance;
  const accumulator = legs.reduce((a, l) => a * l.odds, 1);
  const bestSingle = Math.max(...legs.map((l) => l.odds));
  odds = Math.max(Math.min(odds, accumulator), bestSingle);
  // Shown with 2 decimals: round down.
  odds = Math.floor(odds * 100 + 1e-9) / 100;
  return { ok: true, odds, legs: legs.length, correlation };
}

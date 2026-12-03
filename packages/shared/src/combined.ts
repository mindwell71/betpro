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
import { GOAL_LINES, MARKETS, ouKey, ouLine, settleSelection } from './betting';

export const COMBINABLE_MARKETS = ['1x2', 'double_chance', 'over_under_1_5', 'over_under_2_5', 'over_under_3_5', 'over_under_4_5', 'btts'] as const;
export type CombinableMarket = (typeof COMBINABLE_MARKETS)[number];
/** At most one pick from each group: the result (1X2 or double chance), the goals line, both teams to score. */
const family = (k: string) => (k === '1x2' || k === 'double_chance' ? 'result' : ouLine(k) !== null ? 'goals' : k);
export const COMBINED_MIN_LEGS = 2;
export const COMBINED_MAX_LEGS = 3;

/** Odds (decimal) of every outcome of each market available for the match, e.g. { '1x2': { '1': 2.3, X: 3.4, '2': 2.9 } }. */
export type MatchMarketOdds = Partial<Record<CombinableMarket, Record<string, number>>>;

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

/**
 * Margin-free chance of one pick. Double chance outcomes overlap (each result is in two of the
 * three picks), so their chances add up to 2, not 1.
 */
function fairChance(marketKey: string, odds: Record<string, number>, label: string): number {
  if (marketKey !== 'double_chance') return fair(odds)[label]!;
  const total = Object.values(odds).reduce((a, o) => a + 1 / o, 0);
  return ((1 / odds[label]!) * 2) / total;
}

function modelChances(grid: number[][]) {
  let home = 0;
  let draw = 0;
  let btts = 0;
  const over: Record<string, number> = {};
  for (const l of GOAL_LINES) over[ouKey(l)] = 0;
  for (let h = 0; h <= MAX_GOALS; h++) {
    for (let a = 0; a <= MAX_GOALS; a++) {
      const p = grid[h]![a]!;
      if (h > a) home += p;
      else if (h === a) draw += p;
      for (const l of GOAL_LINES) if (h + a > l) over[ouKey(l)]! += p;
      if (h > 0 && a > 0) btts += p;
    }
  }
  return { home, draw, away: 1 - home - draw, btts, over };
}

/** Expected goals (home, away) that best reproduce the match's market chances. */
export function fitGoalModel(m: MatchMarketOdds): { lh: number; la: number } {
  type C = ReturnType<typeof modelChances>;
  const targets: [(c: C) => number, number][] = [];
  if (m['1x2'] && ['1', 'X', '2'].every((k) => k in m['1x2']!)) {
    const f = fair(m['1x2']);
    targets.push([(c) => c.home, f['1']!], [(c) => c.draw, f.X!], [(c) => c.away, f['2']!]);
  } else if (m.double_chance && ['1X', '12', 'X2'].every((k) => k in m.double_chance!)) {
    // Double chance odds overlap (each outcome is in two picks): chance ≈ (1/odds) scaled so they add up to 2.
    const inv = { '1X': 1 / m.double_chance['1X']!, '12': 1 / m.double_chance['12']!, X2: 1 / m.double_chance.X2! };
    const k = 2 / (inv['1X'] + inv['12'] + inv.X2);
    targets.push([(c) => c.home + c.draw, inv['1X'] * k], [(c) => c.home + c.away, inv['12'] * k], [(c) => c.draw + c.away, inv.X2 * k]);
  }
  for (const l of GOAL_LINES) {
    const o = m[ouKey(l) as CombinableMarket];
    if (o && 'Over' in o && 'Under' in o) {
      const key = ouKey(l);
      targets.push([(c) => c.over[key]!, fair(o).Over!]);
    }
  }
  if (m.btts && 'Yes' in m.btts && 'No' in m.btts) targets.push([(c) => c.btts, fair(m.btts).Yes!]);
  if (targets.length === 0) return { lh: 1.35, la: 1.1 };
  const err = (lh: number, la: number) => {
    const c = modelChances(scoreGrid(lh, la));
    return targets.reduce((s, [f, t]) => s + (f(c) - t) ** 2, 0);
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

const NAMES: Record<string, string> = Object.fromEntries(Object.entries(MARKETS).map(([k, v]) => [k, v.name]));

/** `model`: expected goals already fitted for this match (saves refitting when pricing many cells). */
export function priceCombined(match: MatchMarketOdds, legs: ComboLeg[], marginBp: number, model?: { lh: number; la: number }): ComboPrice {
  if (legs.length < COMBINED_MIN_LEGS) return { ok: false, reason: 'too_few', message: 'Pick at least 2 markets for a COMBINED bet' };
  if (legs.length > COMBINED_MAX_LEGS) return { ok: false, reason: 'too_many', message: `A COMBINED bet can have at most ${COMBINED_MAX_LEGS} selections` };
  const groups = new Set<string>();
  for (const l of legs) {
    if (!(COMBINABLE_MARKETS as readonly string[]).includes(l.marketKey)) return { ok: false, reason: 'not_combinable', message: `${NAMES[l.marketKey] ?? 'This market'} can't be part of a COMBINED bet` };
    const g = family(l.marketKey);
    if (groups.has(g))
      return { ok: false, reason: 'same_market', message: g === 'result' ? 'Only one pick for the match result (1X2 or double chance)' : g === 'goals' ? 'Only one total-goals pick' : `Only one pick per market (${NAMES[l.marketKey]})` };
    groups.add(g);
  }
  // Each pick's fair chance from its own market.
  const pMarket: number[] = [];
  for (const l of legs) {
    const odds = match[l.marketKey as CombinableMarket] as Record<string, number> | undefined;
    if (!odds || !(l.label in odds)) return { ok: false, reason: 'no_prices', message: 'Prices for this match are not complete right now' };
    pMarket.push(fairChance(l.marketKey, odds, l.label));
  }

  const { lh, la } = model ?? fitGoalModel(match);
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

/* ---------------- ready-made COMBINED tables ---------------- */

export interface ComboCellLeg {
  selectionId: number;
  marketKey: string;
  marketName: string;
  label: string;
  selectionName: string;
  odds: number;
}
export interface ComboCell {
  /** e.g. "1X & U" */
  label: string;
  odds: number;
  legs: ComboCellLeg[];
}
export interface ComboTable {
  key: string;
  title: string;
  /** Rows start with the goal line (1.5, 2.5…). */
  lineColumn: boolean;
  rows: { line: string | null; cells: (ComboCell | null)[] }[];
}

type CellDef = { label: string; legs: [string, string][] };
type TableDef = { key: string; title: string; lineColumn: boolean; rows: { line: string | null; cells: CellDef[] }[] };

const SIDE = { U: 'Under', O: 'Over' } as const;
function tableDefs(): TableDef[] {
  const byLine = (picks: string[], resultKey: '1x2' | 'double_chance', sep: string) =>
    GOAL_LINES.flatMap((l) =>
      (['U', 'O'] as const).map((side) => ({
        line: l.toFixed(1),
        cells: picks.map((p) => ({ label: `${p}${sep}${side}`, legs: [[resultKey, p], [ouKey(l), SIDE[side]]] as [string, string][] })),
      })),
    );
  const bothRows = (picks: string[], resultKey: '1x2' | 'double_chance', yes: string, no: string) =>
    ([[yes, 'Yes'], [no, 'No']] as const).map(([word, label]) => ({
      line: null,
      cells: picks.map((p) => ({ label: `${p} & ${word}`, legs: [[resultKey, p], ['btts', label]] as [string, string][] })),
    }));
  return [
    { key: '1x2_ou', title: '1X2 & Under/Over', lineColumn: true, rows: byLine(['1', 'X', '2'], '1x2', '&') },
    { key: 'dc_ou', title: 'Double chance & Under/Over', lineColumn: true, rows: byLine(['1X', 'X2', '12'], 'double_chance', ' & ') },
    { key: '1x2_btts', title: '1X2 & GG/NG', lineColumn: false, rows: bothRows(['1', 'X', '2'], '1x2', 'GG', 'NG') },
    { key: 'dc_btts', title: 'Double chance & GG/NG', lineColumn: false, rows: bothRows(['1X', 'X2', '12'], 'double_chance', 'Y', 'N') },
    {
      key: 'btts_ou',
      title: 'GG & U/O 2.5',
      lineColumn: false,
      rows: (['U', 'O'] as const).map((side) => ({
        line: null,
        cells: [
          { label: `GG&${side}`, legs: [['btts', 'Yes'], ['over_under_2_5', SIDE[side]]] as [string, string][] },
          { label: `NG&${side}`, legs: [['btts', 'No'], ['over_under_2_5', SIDE[side]]] as [string, string][] },
        ],
      })),
    },
  ];
}

/** How a pick reads on the bet slip and ticket, e.g. "Liverpool or draw". */
export function pickName(marketKey: string, label: string, fallback: string, home: string, away: string): string {
  if (marketKey === '1x2') return label === '1' ? home : label === '2' ? away : 'Draw';
  if (marketKey === 'double_chance') return label === '1X' ? `${home} or draw` : label === '12' ? `${home} or ${away}` : label === 'X2' ? `Draw or ${away}` : fallback;
  return withTeams(fallback, home, away);
}

/** "Home −1.5" → "Liverpool −1.5", "Home team total goals 2.5" → "Liverpool total goals 2.5". */
export function withTeams(text: string, home: string, away: string): string {
  return text
    .replace(/\bHome team\b/g, home)
    .replace(/\bAway team\b/g, away)
    .replace(/\bHome\b/g, home)
    .replace(/\bAway\b/g, away);
}

/**
 * Every ready-made COMBINED of a match, priced from its real markets (one fit of the goal model
 * for all cells). A cell whose markets are missing, locked or that can't be combined is null;
 * empty rows and tables are left out. The price is checked again when the ticket is placed.
 */
export function buildCombinedTables(
  markets: readonly { key: string; name: string; selections: readonly { id: number; label: string; name: string; odds: number; locked?: boolean }[] }[],
  marginBp: number,
  teams: { home: string; away: string },
): ComboTable[] {
  const match: MatchMarketOdds = {};
  const sel = new Map<string, { id: number; name: string; odds: number; marketName: string }>();
  for (const m of markets) {
    if (!(COMBINABLE_MARKETS as readonly string[]).includes(m.key)) continue;
    const odds: Record<string, number> = {};
    for (const s of m.selections) {
      odds[s.label] = s.odds;
      if (!s.locked) sel.set(`${m.key}|${s.label}`, { id: s.id, name: s.name, odds: s.odds, marketName: m.name });
    }
    match[m.key as CombinableMarket] = odds;
  }
  if (sel.size < 2) return [];
  const model = fitGoalModel(match);
  const out: ComboTable[] = [];
  for (const t of tableDefs()) {
    const rows = t.rows
      .map((r) => ({
        line: r.line,
        cells: r.cells.map((c): ComboCell | null => {
          const legs = c.legs.map(([k, l]) => ({ k, l, s: sel.get(`${k}|${l}`) }));
          if (legs.some((x) => !x.s)) return null;
          const priced = priceCombined(match, legs.map((x) => ({ marketKey: x.k, label: x.l, odds: x.s!.odds })), marginBp, model);
          if (!priced.ok) return null;
          return {
            label: c.label,
            odds: priced.odds,
            legs: legs.map((x) => ({ selectionId: x.s!.id, marketKey: x.k, marketName: x.s!.marketName, label: x.l, selectionName: pickName(x.k, x.l, x.s!.name, teams.home, teams.away), odds: x.s!.odds })),
          };
        }),
      }))
      .filter((r) => r.cells.some(Boolean));
    if (rows.length) out.push({ key: t.key, title: t.title, lineColumn: t.lineColumn, rows });
  }
  return out;
}

import { describe, expect, it } from 'vitest';
import { decidedByScore, ouLine, settleSelection } from './betting';
import { buildCombinedTables, priceCombined } from './combined';

describe('double chance and the goal lines', () => {
  it('settle from the score after 90 minutes', () => {
    expect(settleSelection('double_chance', '1X', 1, 1)).toBe('won');
    expect(settleSelection('double_chance', '1X', 0, 1)).toBe('lost');
    expect(settleSelection('double_chance', '12', 2, 2)).toBe('lost');
    expect(settleSelection('double_chance', '12', 0, 3)).toBe('won');
    expect(settleSelection('double_chance', 'X2', 3, 0)).toBe('lost');
    expect(settleSelection('double_chance', 'nope', 3, 0)).toBe('void');
    expect(settleSelection('over_under_1_5', 'Over', 1, 1)).toBe('won');
    expect(settleSelection('over_under_3_5', 'Over', 2, 1)).toBe('lost');
    expect(settleSelection('over_under_4_5', 'Under', 2, 2)).toBe('won');
    expect(ouLine('over_under_3_5')).toBe(3.5);
    expect(ouLine('btts')).toBeNull();
  });

  it('a goal line is decided (and disappears live) once the goals pass it', () => {
    expect(decidedByScore('over_under_1_5', 1, 1)).toBe(true);
    expect(decidedByScore('over_under_3_5', 2, 1)).toBe(false);
    expect(decidedByScore('over_under_3_5', 3, 1)).toBe(true);
    expect(decidedByScore('double_chance', 5, 0)).toBe(false);
  });
});

const ODDS: Record<string, Record<string, number>> = {
  '1x2': { '1': 1.5, X: 4.4, '2': 6.5 },
  double_chance: { '1X': 1.12, '12': 1.25, X2: 2.55 },
  over_under_1_5: { Over: 1.22, Under: 4.2 },
  over_under_2_5: { Over: 1.72, Under: 2.1 },
  over_under_3_5: { Over: 2.75, Under: 1.42 },
  over_under_4_5: { Over: 4.8, Under: 1.17 },
  btts: { Yes: 1.85, No: 1.95 },
};
let id = 0;
const MARKETS = Object.entries(ODDS).map(([key, sels]) => ({ key, name: key, selections: Object.entries(sels).map(([label, odds]) => ({ id: ++id, label, name: label, odds })) }));

describe('ready-made COMBINED tables', () => {
  it('lays out the groups like the reference: goal lines × Under/Over, and the GG/NG grids', () => {
    const t0 = Date.now();
    const tables = buildCombinedTables(MARKETS, 500, { home: 'Liverpool', away: 'Arsenal' });
    expect(Date.now() - t0).toBeLessThan(1500); // one model fit for every cell
    expect(tables.map((t) => t.title)).toEqual(['Result + Goals', 'Double chance + Goals', 'Result + Both teams score', 'Double chance + Both teams score', 'Both teams score + Goals 2.5']);
    const ou = tables[0]!;
    expect(ou.rows.map((r) => r.line)).toEqual(['1.5', '1.5', '2.5', '2.5', '3.5', '3.5', '4.5', '4.5']);
    expect(ou.rows[0]!.cells.map((c) => c?.label)).toEqual(['1 + Under', 'X + Under', '2 + Under']);
    expect(ou.rows[1]!.cells.map((c) => c?.label)).toEqual(['1 + Over', 'X + Over', '2 + Over']);
    expect(tables[1]!.rows[0]!.cells.map((c) => c?.label)).toEqual(['1X + Under', 'X2 + Under', '12 + Under']);
    expect(tables[2]!.rows.map((r) => r.cells.map((c) => c?.label))).toEqual([['1 + Yes', 'X + Yes', '2 + Yes'], ['1 + No', 'X + No', '2 + No']]);
    expect(tables[3]!.rows[1]!.cells[0]!.label).toBe('1X + No');
    expect(tables[4]!.rows.map((r) => r.cells.map((c) => c?.label))).toEqual([['Yes + Under', 'No + Under'], ['Yes + Over', 'No + Over']]);
  });

  it('every price is between the best single pick and the two picks as separate bets, and names read well', () => {
    const tables = buildCombinedTables(MARKETS, 500, { home: 'Liverpool', away: 'Arsenal' });
    for (const t of tables)
      for (const r of t.rows)
        for (const c of r.cells) {
          if (!c) continue;
          expect(c.legs).toHaveLength(2);
          expect(c.odds).toBeGreaterThanOrEqual(Math.max(c.legs[0]!.odds, c.legs[1]!.odds));
          expect(c.odds).toBeLessThanOrEqual(c.legs[0]!.odds * c.legs[1]!.odds + 1e-9);
        }
    const cell = tables[1]!.rows[0]!.cells[0]!; // 1X & Under 1.5
    expect(cell.legs.map((l) => l.selectionName)).toEqual(['Liverpool or draw', 'Under']);
    // Favourite to win with goals goes together: cheaper than separate bets.
    const winOver = tables[0]!.rows[3]!.cells[0]!; // 1 & Over 2.5
    expect(winOver.odds).toBeLessThan(1.5 * 1.72);
  });

  it('double chance is priced from its own chance (overlapping outcomes), not stuck at the separate-bets price', () => {
    const tables = buildCombinedTables(MARKETS, 500, { home: 'H', away: 'A' });
    const dc = tables[1]!;
    // X2 & Under 2.5: a low-scoring game helps the underdog avoid defeat → well below 2.55 × 2.10 = 5.35.
    const x2Under = dc.rows[2]!.cells[1]!;
    expect(x2Under.label).toBe('X2 + Under');
    expect(x2Under.odds).toBeLessThan(4.5);
    expect(x2Under.odds).toBeGreaterThan(2.55);
    // Under and Over of the same line are different prices.
    expect(dc.rows[2]!.cells[0]!.odds).not.toBe(dc.rows[3]!.cells[0]!.odds);
  });

  it('missing or locked markets leave the cell (or the whole group) out', () => {
    const noDc = MARKETS.filter((m) => m.key !== 'double_chance');
    const t = buildCombinedTables(noDc, 500, { home: 'H', away: 'A' });
    expect(t.map((x) => x.key)).toEqual(['1x2_ou', '1x2_btts', 'btts_ou']);
    const locked = MARKETS.map((m) => (m.key === 'over_under_4_5' ? { ...m, selections: m.selections.map((s) => ({ ...s, locked: true })) } : m));
    expect(buildCombinedTables(locked, 500, { home: 'H', away: 'A' })[0]!.rows.map((r) => r.line)).not.toContain('4.5');
    expect(buildCombinedTables([], 500, { home: 'H', away: 'A' })).toEqual([]);
  });

  it('only one result pick and one goals pick per COMBINED', () => {
    const m = ODDS as never;
    expect(priceCombined(m, [{ marketKey: '1x2', label: '1', odds: 1.5 }, { marketKey: 'double_chance', label: '1X', odds: 1.12 }], 500)).toMatchObject({ ok: false, reason: 'same_market' });
    expect(priceCombined(m, [{ marketKey: 'over_under_1_5', label: 'Over', odds: 1.22 }, { marketKey: 'over_under_3_5', label: 'Under', odds: 1.42 }], 500)).toMatchObject({ ok: false, reason: 'same_market' });
    expect(priceCombined(m, [{ marketKey: 'double_chance', label: 'X2', odds: 2.55 }, { marketKey: 'over_under_3_5', label: 'Over', odds: 2.75 }, { marketKey: 'btts', label: 'Yes', odds: 1.85 }], 500)).toMatchObject({ ok: true, legs: 3 });
  });
});

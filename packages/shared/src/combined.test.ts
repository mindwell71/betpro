import { describe, expect, it } from 'vitest';
import { fitGoalModel, priceCombined, scoreGrid, type MatchMarketOdds } from './combined';

// Liverpool (home) favourites, a fairly open game.
const MATCH: MatchMarketOdds = {
  '1x2': { '1': 1.5, X: 4.4, '2': 6.5 },
  over_under_2_5: { Over: 1.72, Under: 2.1 },
  btts: { Yes: 1.85, No: 1.95 },
};
const leg = (marketKey: string, label: string) => {
  const odds = (MATCH as Record<string, Record<string, number>>)[marketKey]![label]!;
  return { marketKey, label, odds };
};

describe('goal model', () => {
  it('fits expected goals that reproduce the market', () => {
    const { lh, la } = fitGoalModel(MATCH);
    expect(lh).toBeGreaterThan(la); // the favourite scores more
    expect(lh + la).toBeGreaterThan(2.3);
    expect(lh + la).toBeLessThan(3.6);
    const total = scoreGrid(lh, la).flat().reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(0.999);
  });
});

describe('priceCombined', () => {
  it('Liverpool to win + Over 2.5: one COMBINED price, below the accumulator because the picks go together', () => {
    const r = priceCombined(MATCH, [leg('1x2', '1'), leg('over_under_2_5', 'Over')], 500);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.legs).toBe(2);
    expect(r.correlation).toBeGreaterThan(1); // positively correlated
    expect(r.odds).toBeLessThan(1.5 * 1.72); // never better than separate bets
    expect(r.odds).toBeGreaterThanOrEqual(1.72); // never worse than the best single pick
    expect(Number.isInteger(Math.round(r.odds * 100))).toBe(true);
  });

  it('negatively correlated picks are priced higher than independent ones would be, but capped at the accumulator', () => {
    const r = priceCombined(MATCH, [leg('1x2', '2'), leg('btts', 'No')], 500);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.odds).toBeLessThanOrEqual(6.5 * 1.95);
    expect(r.odds).toBeGreaterThanOrEqual(6.5);
  });

  it('three markets together', () => {
    const r = priceCombined(MATCH, [leg('1x2', '1'), leg('over_under_2_5', 'Over'), leg('btts', 'Yes')], 500);
    expect(r).toMatchObject({ ok: true, legs: 3 });
  });

  it('refuses impossible, duplicate, incompatible and too-small combinations', () => {
    // A draw with 3+ goals needs both teams to score.
    expect(priceCombined(MATCH, [leg('1x2', 'X'), leg('over_under_2_5', 'Over'), leg('btts', 'No')], 500)).toMatchObject({ ok: false, reason: 'impossible' });
    expect(priceCombined(MATCH, [leg('1x2', '1'), leg('1x2', '2')], 500)).toMatchObject({ ok: false, reason: 'same_market' });
    expect(priceCombined(MATCH, [leg('1x2', '1')], 500)).toMatchObject({ ok: false, reason: 'too_few' });
    expect(priceCombined(MATCH, [leg('1x2', '1'), { marketKey: 'corners', label: 'Over', odds: 1.9 }], 500)).toMatchObject({ ok: false, reason: 'not_combinable' });
    expect(priceCombined({ '1x2': MATCH['1x2'] }, [leg('1x2', '1'), leg('btts', 'Yes')], 500)).toMatchObject({ ok: false, reason: 'no_prices' });
  });

  it('a higher margin gives lower odds', () => {
    const a = priceCombined(MATCH, [leg('1x2', '1'), leg('over_under_2_5', 'Over')], 300);
    const b = priceCombined(MATCH, [leg('1x2', '1'), leg('over_under_2_5', 'Over')], 1500);
    expect(a.ok && b.ok && a.odds > b.odds).toBe(true);
  });

  it('picks that work against each other are capped at the accumulator price (never better than separate bets)', () => {
    // A strong favourite winning often means a clean sheet: "Liverpool win + both teams score" is less likely together.
    const r = priceCombined(MATCH, [leg('1x2', '1'), leg('btts', 'Yes')], 500);
    expect(r.ok && r.correlation < 1).toBe(true);
    expect(r.ok && r.odds).toBe(2.77); // 1.50 × 1.85 = 2.775 → 2.77
  });
});

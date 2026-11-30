/**
 * Display-side odds math for the bet slip. Authoritative settlement maths will live in the
 * API and use integer minor units; these helpers only power the "potential return" preview.
 */

/** Combined decimal odds of an accumulator (product of legs), rounded to 2 dp. */
export function accumulatorOdds(odds: readonly number[]): number {
  if (odds.length === 0) return 0;
  for (const o of odds) {
    if (!Number.isFinite(o) || o < 1) throw new RangeError(`Invalid decimal odds: ${o}`);
  }
  const product = odds.reduce((acc, o) => acc * o, 1);
  return Math.round(product * 100) / 100;
}

/** Potential return (stake × odds), rounded down to 2 dp so we never over-promise. */
export function potentialReturn(stake: number, totalOdds: number): number {
  if (!Number.isFinite(stake) || stake <= 0 || totalOdds <= 0) return 0;
  return Math.floor(stake * totalOdds * 100) / 100;
}

export function formatOdds(odds: number): string {
  return odds.toFixed(2);
}

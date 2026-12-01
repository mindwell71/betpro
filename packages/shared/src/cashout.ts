/**
 * Cash-out value of an open ticket. Deliberately in the company's favour:
 * - each remaining selection's chance comes from the CURRENT odds with the bookmaker margin
 *   still in them (1 / odds), which is lower than the fair chance;
 * - then the cash-out deduction (e.g. 10%) is taken off;
 * - rounded down to the cent.
 * Returns null when no cash out may be offered.
 */
export type CashoutLeg =
  | { state: 'won' }
  | { state: 'void' }
  | { state: 'lost' }
  | { state: 'pending'; oddsNowMilli: number };

export function cashoutOffer(potentialPayoutCents: number, legs: CashoutLeg[], marginBp: number): number | null {
  if (!Number.isSafeInteger(potentialPayoutCents) || potentialPayoutCents <= 0) return null;
  if (legs.some((l) => l.state === 'lost')) return null;
  const pending = legs.filter((l): l is Extract<CashoutLeg, { state: 'pending' }> => l.state === 'pending');
  if (pending.length === 0) return null; // about to be settled anyway
  if (pending.some((l) => !Number.isFinite(l.oddsNowMilli) || l.oddsNowMilli < 1000)) return null;
  const chance = pending.reduce((p, l) => p * (1000 / l.oddsNowMilli), 1);
  const value = Math.floor(potentialPayoutCents * chance * (1 - Math.min(Math.max(marginBp, 0), 10_000) / 10_000));
  return value >= 1 && value < potentialPayoutCents ? value : null;
}

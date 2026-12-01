/**
 * Betting maths and settlement rules, shared by the API and the website.
 *
 * Odds are integers × 1000 ("milli-odds": 2.30 → 2300) and money is integer US cents, so all
 * calculations are exact. Payouts are always rounded DOWN to the cent.
 */

export const toOddsMilli = (odds: number): number => Math.round(odds * 1000);
export const fromOddsMilli = (milli: number): number => milli / 1000;

/** stake × odds₁ × odds₂ … rounded down to the cent (exact, using BigInt). */
export function payoutCents(stakeCents: number, oddsMilli: readonly number[]): number {
  if (!Number.isSafeInteger(stakeCents) || stakeCents <= 0) return 0;
  let num = BigInt(stakeCents);
  let den = 1n;
  for (const o of oddsMilli) {
    if (!Number.isInteger(o) || o < 1000) throw new RangeError(`Invalid odds: ${o}`);
    num *= BigInt(o);
    den *= 1000n;
  }
  return Number(num / den);
}

/** Combined odds × 1000, rounded down (for display/storage). */
export function combinedOddsMilli(oddsMilli: readonly number[]): number {
  if (oddsMilli.length === 0) return 1000;
  let num = 1n;
  for (const o of oddsMilli) num *= BigInt(o);
  return Number(num / 1000n ** BigInt(oddsMilli.length - 1));
}

/* ---------------- settlement ---------------- */

export type SelectionOutcome = 'won' | 'lost' | 'void';

/** Market keys the platform offers. Selections are identified by their label within a market. */
export const MARKETS = {
  '1x2': { name: 'Match result', labels: ['1', 'X', '2'] },
  double_chance: { name: 'Double chance', labels: ['1X', '12', 'X2'] },
  over_under_1_5: { name: 'Total goals 1.5', labels: ['Over', 'Under'] },
  over_under_2_5: { name: 'Total goals 2.5', labels: ['Over', 'Under'] },
  over_under_3_5: { name: 'Total goals 3.5', labels: ['Over', 'Under'] },
  over_under_4_5: { name: 'Total goals 4.5', labels: ['Over', 'Under'] },
  btts: { name: 'Both teams to score', labels: ['Yes', 'No'] },
} as const;
export type MarketKey = keyof typeof MARKETS;

/** Total-goals lines we offer, and their market keys ("over_under_2_5" ↔ 2.5). */
export const GOAL_LINES = [1.5, 2.5, 3.5, 4.5] as const;
export const ouKey = (line: number) => `over_under_${Math.floor(line)}_5`;
/** The goal line of an over/under market key, or null. */
export function ouLine(marketKey: string): number | null {
  const m = /^over_under_(\d)_5$/.exec(marketKey);
  return m ? Number(m[1]) + 0.5 : null;
}

/**
 * Whether the live score has already decided a market, so it must disappear from the site.
 * Goals can only go up, so: Over/Under 2.5 is decided once 3 goals are scored (1.5 at 2, and so on), and "both teams
 * to score" once both teams have scored. The match result is only decided at full time.
 */
export function decidedByScore(marketKey: string, home: number | null, away: number | null): boolean {
  if (home === null || away === null) return false;
  const line = ouLine(marketKey);
  if (line !== null) return home + away > line;
  switch (marketKey) {
    case 'btts':
      return home > 0 && away > 0;
    default:
      return false;
  }
}

/**
 * Result of one selection from the score after regular time (90 minutes + stoppage).
 * Extra time and penalties do not count, as is standard for these markets.
 */
export function settleSelection(marketKey: string, label: string, home: number, away: number): SelectionOutcome {
  const line = ouLine(marketKey);
  if (line !== null) {
    const over = home + away > line;
    if (label === 'Over') return over ? 'won' : 'lost';
    if (label === 'Under') return over ? 'lost' : 'won';
    return 'void';
  }
  switch (marketKey) {
    case '1x2': {
      const result = home > away ? '1' : home < away ? '2' : 'X';
      return label === result ? 'won' : MARKETS['1x2'].labels.includes(label as '1') ? 'lost' : 'void';
    }
    case 'double_chance': {
      const result = home > away ? '1' : home < away ? '2' : 'X';
      if (!(MARKETS.double_chance.labels as readonly string[]).includes(label)) return 'void';
      return label.includes(result) ? 'won' : 'lost';
    }
    case 'btts': {
      const both = home > 0 && away > 0;
      if (label === 'Yes') return both ? 'won' : 'lost';
      if (label === 'No') return both ? 'lost' : 'won';
      return 'void';
    }
    default:
      // A market we don't know how to settle is never guessed: it is voided (stake returned).
      return 'void';
  }
}

export type TicketOutcome =
  | { status: 'open' }
  | { status: 'lost'; payoutCents: 0 }
  | { status: 'won'; payoutCents: number }
  | { status: 'void'; payoutCents: number };

/**
 * A ticket is lost as soon as one selection loses; open while any selection is pending;
 * otherwise it pays stake × the odds of the winning selections (void selections count as 1.00).
 * If every selection is void the stake is returned.
 */
export function evaluateTicket(stakeCents: number, legs: readonly { result: 'pending' | SelectionOutcome; oddsMilli: number }[]): TicketOutcome {
  if (legs.some((l) => l.result === 'lost')) return { status: 'lost', payoutCents: 0 };
  if (legs.some((l) => l.result === 'pending')) return { status: 'open' };
  const won = legs.filter((l) => l.result === 'won').map((l) => l.oddsMilli);
  if (won.length === 0) return { status: 'void', payoutCents: stakeCents };
  return { status: 'won', payoutCents: payoutCents(stakeCents, won) };
}

/* ---------------- company commission on winnings ---------------- */

/** BetProStar keeps this share of NET winnings (winnings minus the stake) on winning tickets: 4000 = 40%. */
export const HOUSE_COMMISSION_BP = 4000;

export interface WinningsSplit {
  /** stake × odds before commission */
  grossCents: number;
  /** gross − stake */
  netWinningsCents: number;
  /** BetProStar's share of the net winnings (rounded down, in the customer's favour) */
  commissionCents: number;
  /** What the customer receives: stake + the rest of the net winnings */
  payoutCents: number;
}

/**
 * Splits a winning ticket's gross return. Commission is taken only from net winnings, never from
 * the stake, and is 0 when there are no net winnings (e.g. odds that only return the stake).
 */
export function splitWinnings(stakeCents: number, grossCents: number, commissionBp: number = HOUSE_COMMISSION_BP): WinningsSplit {
  const net = Math.max(0, grossCents - stakeCents);
  const commission = Math.floor((net * commissionBp) / 10_000);
  return { grossCents, netWinningsCents: net, commissionCents: commission, payoutCents: grossCents - commission };
}

/** Potential payout shown on the bet slip and stored on the ticket (after commission). */
export function potentialPayoutAfterCommission(stakeCents: number, oddsMilli: readonly number[], commissionBp: number = HOUSE_COMMISSION_BP): WinningsSplit {
  return splitWinnings(stakeCents, payoutCents(stakeCents, oddsMilli), commissionBp);
}

export type LegResult = 'pending' | SelectionOutcome;

/**
 * A ticket's units: each normal selection is one unit; the picks of a COMBINED selection
 * (same comboGroup) form ONE unit at the combined price. A COMBINED unit is lost if any pick
 * lost, pending while any pick is pending, void if any pick is void (e.g. the match was
 * postponed), and won only when every pick won.
 */
export function ticketUnits(legs: readonly { result: LegResult; oddsMilli: number; comboGroup?: number | null; comboOddsMilli?: number | null }[]): { result: LegResult; oddsMilli: number }[] {
  const units: { result: LegResult; oddsMilli: number }[] = [];
  const groups = new Map<number, { results: LegResult[]; oddsMilli: number }>();
  for (const l of legs) {
    if (l.comboGroup == null) {
      units.push({ result: l.result, oddsMilli: l.oddsMilli });
      continue;
    }
    const g = groups.get(l.comboGroup) ?? { results: [], oddsMilli: l.comboOddsMilli ?? l.oddsMilli };
    g.results.push(l.result);
    groups.set(l.comboGroup, g);
  }
  for (const g of groups.values()) {
    const r = g.results;
    const result: LegResult = r.includes('lost') ? 'lost' : r.includes('pending') ? 'pending' : r.includes('void') ? 'void' : 'won';
    units.push({ result, oddsMilli: g.oddsMilli });
  }
  return units;
}

/* ---------------- one-loss refund ---------------- */

export interface OneLossRules {
  enabled: boolean;
  /** Total odds must be ABOVE this (milli-odds; 25000 = 25.00). */
  minOddsMilli: number;
  /** Refund = (total odds ÷ divisor) ÷ losing odds, in dollars (milli-odds; 25000 = 25). */
  divisorMilli: number;
  /** Tickets staked below this don't qualify (0 = any stake). */
  minStakeCents: number;
  /** Upper limit on one refund (0 = no limit). */
  maxRefundCents: number;
}

export type OneLossResult =
  | { eligible: true; refundCents: number; totalOddsMilli: number; losingOddsMilli: number }
  | { eligible: false; reason: 'disabled' | 'free_bet' | 'stake_too_low' | 'pending' | 'not_one_loss' | 'odds_too_low' | 'zero' };

/**
 * One losing match refund: a ticket with total odds above 25.00 and exactly ONE losing match
 * (every other match decided) gets back (total odds ÷ 25) ÷ losing match odds, in dollars.
 * It does not depend on the stake. Example: total 100.00, losing match 2.00 → 100 ÷ 25 ÷ 2 = $2.00.
 *
 * `units` are the ticket's matches as ticketUnits() returns them (a COMBINED selection is one
 * match). Void matches count as 1.00, like on any multiple. Rounded down to the cent.
 */
export function oneLossRefund(units: readonly { result: LegResult; oddsMilli: number }[], stakeCents: number, isFreeBet: boolean, r: OneLossRules): OneLossResult {
  if (!r.enabled) return { eligible: false, reason: 'disabled' };
  if (isFreeBet) return { eligible: false, reason: 'free_bet' };
  if (stakeCents < r.minStakeCents) return { eligible: false, reason: 'stake_too_low' };
  if (units.some((u) => u.result === 'pending')) return { eligible: false, reason: 'pending' };
  const lost = units.filter((u) => u.result === 'lost');
  if (lost.length !== 1) return { eligible: false, reason: 'not_one_loss' };
  const totalOddsMilli = combinedOddsMilli(units.filter((u) => u.result !== 'void').map((u) => u.oddsMilli));
  if (totalOddsMilli <= r.minOddsMilli) return { eligible: false, reason: 'odds_too_low' };
  const losingOddsMilli = lost[0]!.oddsMilli;
  // dollars = total ÷ divisor ÷ losing  →  cents = 100 × 1000 × totalMilli ÷ (divisorMilli × losingMilli)
  let refundCents = Number((100_000n * BigInt(totalOddsMilli)) / (BigInt(r.divisorMilli) * BigInt(losingOddsMilli)));
  if (r.maxRefundCents > 0) refundCents = Math.min(refundCents, r.maxRefundCents);
  if (refundCents <= 0) return { eligible: false, reason: 'zero' };
  return { eligible: true, refundCents, totalOddsMilli, losingOddsMilli };
}

import { z } from 'zod';
import { LATE_MARKET_GROUP_IDS, LATE_MARKET_GROUPS, type LateMarketGroup } from './live-markets';
import { formatUsd } from './commission';

/** Betting settings staff can change in the admin panel. Missing values use the server defaults. */
/** "6 hours", "1 day", "2 days 12 hours". */
export function expiryText(hours: number): string {
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  return [d ? part(d, 'day') : '', h ? part(h, 'hour') : ''].filter(Boolean).join(' ') || '0 hours';
}

export const bettingSettingsSchema = z
  .object({
    bettingEnabled: z.boolean(),
    liveBettingEnabled: z.boolean(),
    minStakeCents: z.number().int().min(1).max(10_000_000),
    maxStakeCents: z.number().int().min(1).max(100_000_000),
    maxPayoutCents: z.number().int().min(1).max(1_000_000_000),
    maxSelections: z.number().int().min(1).max(50),
    postponedVoidHours: z.number().min(0.25).max(240),
    /** Postponement rule: taken off the winnings of a ticket that had a match dropped for not starting in time (basis points: 4000 = 40%). */
    postponedDeductionBp: z.number().int().min(0).max(9000),
    liveBetDelaySeconds: z.number().min(0).max(30),
    liveOddsMaxAgeSeconds: z.number().int().min(5).max(600),
    /** Live prices lock for this long after a goal. */
    liveGoalLockSeconds: z.number().int().min(0).max(600),
    /** Live betting (and cash out) closes at this minute of play. */
    liveCutoffMinute: z.number().int().min(1).max(130),
    /** Live prices lock for this long after a red card (0 = off). */
    liveRedCardLockSeconds: z.number().int().min(0).max(600),
    /** Kinds of market that stay open after liveCutoffMinute (see LATE_MARKET_GROUPS). */
    liveLateMarkets: z.array(z.enum(LATE_MARKET_GROUP_IDS as [LateMarketGroup, ...LateMarketGroup[]])).max(20),
    /** Those kinds close at this minute instead. */
    liveLateCutoffMinute: z.number().int().min(1).max(130),
    /** A team leading by this many goals: prices backing it lock until the lead drops (0 = off). */
    liveBigLeadGoals: z.number().int().min(0).max(10),
    /** Live prices below this lock (milli-odds: 1150 = 1.15; 1000 = off). */
    liveMinOddsMilli: z.number().int().min(1000).max(3000),
    cashoutEnabled: z.boolean(),
    /** Taken off the cash-out value, on top of the margin already in the odds (basis points). */
    cashoutMarginBp: z.number().int().min(0).max(5000),
    /** COMBINED bets (several markets of one match as one selection). */
    combinedEnabled: z.boolean(),
    /** Margin on COMBINED prices, on top of the fair combined chance (basis points). */
    combinedMarginBp: z.number().int().min(0).max(5000),
    /** One losing match refund (see oneLossRefund). */
    oneLossRefundEnabled: z.boolean(),
    /** Total odds must be above this (milli-odds: 25000 = 25.00). */
    oneLossMinOddsMilli: z.number().int().min(2000).max(10_000_000),
    /** Refund = (total odds ÷ this) ÷ losing match odds, in dollars (milli: 25000 = 25). */
    oneLossDivisorMilli: z.number().int().min(1000).max(10_000_000),
    /** Tickets staked below this don't get the refund (0 = any stake). */
    oneLossMinStakeCents: z.number().int().min(0).max(10_000_000),
    /** Largest single refund (0 = no limit). */
    oneLossMaxRefundCents: z.number().int().min(0).max(100_000_000),
    /** Online deposit switches (Dischub). OneMoney is not offered by Dischub and stays unused. */
    depositEcocash: z.boolean(),
    depositOnemoney: z.boolean(),
    depositInnbucks: z.boolean(),
    depositCard: z.boolean(),
    minDepositCents: z.number().int().min(1).max(10_000_000),
    maxDepositCents: z.number().int().min(1).max(100_000_000),
    /** ZiG (Zimbabwe Gold) deposits through Dischub, turned into US dollars when they arrive. */
    zigDepositsEnabled: z.boolean(),
    /** ZiG per $1, in thousandths (32 000 = ZiG 32 for $1). */
    zigPerUsdMilli: z.number().int().min(1).max(100_000_000),
    /** EcoCash withdrawal requests. */
    withdrawalsEnabled: z.boolean(),
    /** Weekdays players may ask for a withdrawal (0 = Sunday … 6 = Saturday), in the reports time zone. */
    withdrawalDays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    minWithdrawalCents: z.number().int().min(1).max(10_000_000),
    maxWithdrawalCents: z.number().int().min(1).max(100_000_000),
    /** Players who received free bets must bet this share of what they deposited (basis points: 5000 = 50%) before a withdrawal is free; 0 = off. */
    withdrawalTurnoverBp: z.number().int().min(0).max(100_000),
    /** Fee on a withdrawal made before that (basis points: 2500 = 25%). */
    withdrawalFeeBp: z.number().int().min(0).max(9000),
    /** A withdrawal cancels unused free bets and takes back what free bets won since the last withdrawal. */
    withdrawalForfeitsFreeBets: z.boolean(),
    /** The most selections (teams) a free-bet ticket may have. */
    freeBetMaxSelections: z.number().int().min(1).max(50),
    /** A free-bet ticket must have at least these total odds (milli; 1000 = no minimum). Each selection may have any odds. */
    freeBetMinTotalOddsMilli: z.number().int().min(1000).max(100_000_000),
    /** Bonus tickets: bets paid from the bonus account. */
    bonusBettingEnabled: z.boolean(),
    bonusMinSelections: z.number().int().min(1).max(50),
    /** The most selections (teams) a bonus ticket may have. */
    bonusMaxSelections: z.number().int().min(1).max(50),
    /** Every selection on a bonus ticket must have at least these odds (milli: 1200 = 1.20). */
    bonusMinSelectionOddsMilli: z.number().int().min(1000).max(1_000_000),
    /** The whole bonus ticket must have at least these total odds (milli). */
    bonusMinTotalOddsMilli: z.number().int().min(1000).max(100_000_000),
    /** The most a bonus ticket can pay (0 = no limit). */
    bonusMaxWinCents: z.number().int().min(0).max(100_000_000),
    /** New bonus money expires this many hours after it is received. */
    bonusExpiryHours: z.number().int().min(1).max(8760),
    /** Deposit bonuses: total stakes needed before the bonus and its winnings can be withdrawn, as a multiple of the bonus (0 = none). */
    depositBonusWagering: z.number().int().min(0).max(50),
    /** Free spins (e.g. Aviator), played through the game provider. */
    freeSpinsEnabled: z.boolean(),
    freeSpinValueCents: z.number().int().min(1).max(100_000),
    freeSpinMaxSpins: z.number().int().min(1).max(1000),
    /** The most one batch of free spins can win (0 = no limit). */
    freeSpinMaxWinCents: z.number().int().min(0).max(100_000_000),
    freeSpinExpiryDays: z.number().int().min(1).max(90),
  })
  .refine((s) => s.minStakeCents <= s.maxStakeCents, { message: 'The minimum stake must not be above the maximum stake', path: ['minStakeCents'] })
  .refine((s) => s.maxStakeCents <= s.maxPayoutCents, { message: 'The maximum win must be at least the maximum stake', path: ['maxPayoutCents'] })
  .refine((s) => s.minDepositCents <= s.maxDepositCents, { message: 'The minimum deposit must not be above the maximum', path: ['minDepositCents'] })
  .refine((s) => s.minWithdrawalCents <= s.maxWithdrawalCents, { message: 'The minimum withdrawal must not be above the maximum', path: ['minWithdrawalCents'] })
  .refine((s) => s.bonusMinSelections <= s.bonusMaxSelections, { message: 'Bonus tickets: the minimum selections must not be above the maximum', path: ['bonusMaxSelections'] });

export type BettingSettings = z.infer<typeof bettingSettingsSchema>;
export const BETTING_SETTING_KEYS = [
  'bettingEnabled',
  'liveBettingEnabled',
  'minStakeCents',
  'maxStakeCents',
  'maxPayoutCents',
  'maxSelections',
  'postponedVoidHours',
  'postponedDeductionBp',
  'liveBetDelaySeconds',
  'liveOddsMaxAgeSeconds',
  'liveGoalLockSeconds',
  'liveCutoffMinute',
  'liveRedCardLockSeconds',
  'liveLateMarkets',
  'liveLateCutoffMinute',
  'liveBigLeadGoals',
  'liveMinOddsMilli',
  'cashoutEnabled',
  'cashoutMarginBp',
  'combinedEnabled',
  'combinedMarginBp',
  'oneLossRefundEnabled',
  'oneLossMinOddsMilli',
  'oneLossDivisorMilli',
  'oneLossMinStakeCents',
  'oneLossMaxRefundCents',
  'depositEcocash',
  'depositOnemoney',
  'depositInnbucks',
  'depositCard',
  'minDepositCents',
  'maxDepositCents',
  'zigDepositsEnabled',
  'zigPerUsdMilli',
  'withdrawalsEnabled',
  'withdrawalDays',
  'minWithdrawalCents',
  'maxWithdrawalCents',
  'withdrawalTurnoverBp',
  'withdrawalFeeBp',
  'withdrawalForfeitsFreeBets',
  'freeBetMaxSelections',
  'freeBetMinTotalOddsMilli',
  'bonusBettingEnabled',
  'bonusMinSelections',
  'bonusMaxSelections',
  'bonusMinSelectionOddsMilli',
  'bonusMinTotalOddsMilli',
  'bonusMaxWinCents',
  'bonusExpiryHours',
  'depositBonusWagering',
  'freeSpinsEnabled',
  'freeSpinValueCents',
  'freeSpinMaxSpins',
  'freeSpinMaxWinCents',
  'freeSpinExpiryDays',
] as const satisfies readonly (keyof BettingSettings)[];

export const RULES_MAX_LENGTH = 20_000;

/** Placeholders that rules text may use; they are replaced with the current settings. */
export function rulesPlaceholders(s: BettingSettings): Record<string, string> {
  const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
  return {
    minStake: formatUsd(s.minStakeCents),
    maxStake: formatUsd(s.maxStakeCents),
    maxWin: formatUsd(s.maxPayoutCents),
    maxSelections: String(s.maxSelections),
    postponedHours: String(s.postponedVoidHours),
    postponedDeduction: pct(s.postponedDeductionBp),
    liveDelay: String(s.liveBetDelaySeconds),
    goalLock: String(s.liveGoalLockSeconds),
    liveCutoff: String(s.liveCutoffMinute),
    liveLateMarkets: s.liveLateMarkets.length ? `${s.liveLateMarkets.map((g) => LATE_MARKET_GROUPS[g]).join('; ')} stay open until the ${s.liveLateCutoffMinute}th minute` : 'No markets stay open after that',
    redCardLock: String(s.liveRedCardLockSeconds),
    bigLead: String(s.liveBigLeadGoals),
    liveMinOdds: (s.liveMinOddsMilli / 1000).toFixed(2),
    cashoutDeduction: pct(s.cashoutMarginBp),
    refundMinOdds: (s.oneLossMinOddsMilli / 1000).toFixed(2),
    refundDivisor: (s.oneLossDivisorMilli / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 }),
    refundMinStake: formatUsd(s.oneLossMinStakeCents),
    refundMax: s.oneLossMaxRefundCents > 0 ? formatUsd(s.oneLossMaxRefundCents) : 'no limit',
    freeBetMaxSelections: String(s.freeBetMaxSelections),
    freeBetMinTotalOddsRule: s.freeBetMinTotalOddsMilli > 1000 ? `total odds of at least ${(s.freeBetMinTotalOddsMilli / 1000).toFixed(2)}` : 'any total odds',
    bonusMinSelections: String(s.bonusMinSelections),
    bonusMaxSelections: String(s.bonusMaxSelections),
    bonusMinOdds: (s.bonusMinSelectionOddsMilli / 1000).toFixed(2),
    bonusMinTotalOdds: (s.bonusMinTotalOddsMilli / 1000).toFixed(2),
    bonusMaxWin: s.bonusMaxWinCents > 0 ? formatUsd(s.bonusMaxWinCents) : 'no limit',
    bonusExpiry: expiryText(s.bonusExpiryHours),
    withdrawalFeeRule: 'no withdrawal fee.',
    freeBetWithdrawalRule: 'When you request a withdrawal, your unused free bets are cancelled and money won with free bets since your last withdrawal is taken back.',
    // Older rules text used "{bonusExpiryDays} days".
    bonusExpiryDays: String(Math.round((s.bonusExpiryHours / 24) * 100) / 100),
    wagering: `${s.depositBonusWagering}x`,
    freeSpinMaxWin: s.freeSpinMaxWinCents > 0 ? formatUsd(s.freeSpinMaxWinCents) : 'no limit',
    freeSpinExpiryDays: String(s.freeSpinExpiryDays),
  };
}

/**
 * BetProStar no longer takes any share of winnings. Rules saved before that change may still
 * describe a commission: those sentences are rewritten (or dropped) so players never see them.
 */
export function withoutCommission(text: string): string {
  return text
    .split('\n')
    .flatMap((line) => {
      if (/receive your stake back plus \{customerShare\}/.test(line)) return ['- On a winning ticket you receive the full amount: your stake multiplied by the odds.'];
      if (/BetProStar keeps \{commission\}/.test(line)) return ['- BetProStar takes nothing from your winnings, your stake or losing tickets.'];
      if (/You receive \$10 \+ \{customerShare\}/.test(line)) return ['- Example: $10 at odds 3.00 pays you $30.'];
      const cleaned = line.replace(/, less BetProStar's \{commission\}/g, '').replace(/ ?\(less BetProStar's \{commission\}\)/g, '');
      return /\{(commission|customerShare)\}/.test(cleaned) ? [] : [cleaned];
    })
    .join('\n');
}

export const renderRules = (text: string, s: BettingSettings) => {
  const values = rulesPlaceholders(s);
  return withoutCommission(text).replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
};

export const DEFAULT_BETTING_RULES = `1. General
- You must be 18 or older to bet on BetProStar.
- One account per person. Bets are accepted only from verified accounts.
- A bet is accepted once you see "Bet placed" and it appears in My bets.

2. Stakes and limits
- Minimum stake per ticket: {minStake}. Maximum stake per ticket: {maxStake}.
- Maximum win per ticket: {maxWin}.
- Up to {maxSelections} selections per ticket. All selections on a multiple must win for the ticket to win.

3. How winning tickets are paid
- On a winning ticket you receive the full amount: your stake multiplied by the odds.
- BetProStar takes nothing from your winnings, your stake or losing tickets.
- Example: $10 at odds 3.00 pays you $30.

4. Settlement
- Football markets are settled on the result after 90 minutes plus stoppage time. Extra time and penalties do not count.
- Results come from our official data provider.
- Markets in the "More markets" section (for example corners, cards and goal scorers) are settled by our team from the official match information after the match, usually within a few hours. If a result can't be confirmed within 72 hours of kick-off, that selection is void. During a match, the ones our live price feed covers are also offered in play; markets that refer to the rest of the match or the next event (for example "next goal" or "rest of match" corners) count only from the moment the bet was placed.

5. Postponed and abandoned matches
- If a match has not started within {postponedHours} hours of its scheduled kick-off, that selection is removed from the ticket.
- The remaining selections are recalculated at their own odds. If they win, {postponedDeduction} is taken off the winnings under this postponement rule.
- If every selection is removed, the stake is refunded.

6. Live betting
- Live bets are accepted only while odds are current. After you tap Place bet there is a {liveDelay}-second check; if the odds changed or the market was suspended in that time, the bet is not accepted.
- A padlock means a price is locked for a moment (for example just after a goal, for {goalLock} seconds, after a red card, for {redCardLock} seconds, or while prices update). It unlocks by itself.
- When a team leads by {bigLead} goals or more, the options backing that team (its win, double chances with it, draw no bet on it) are locked. They unlock when the lead drops.
- Live prices below {liveMinOdds} are locked.
- Markets and options already decided by the score disappear (for example Over/Under 2.5 once three goals are scored, or the correct score 0:0 once a goal is scored). First-half markets close at half time.
- Live betting on a match closes at the {liveCutoff}th minute, and during extra time, penalties or if the match is interrupted. {liveLateMarkets}.

7. COMBINED bets
- Normally you can pick one option per match. COMBINED bets (marked CO) join two picks from the same match into ONE selection with one price, shown below the normal markets in groups such as Result + Goals, Double chance + Goals and Result + Both teams score.
- How to read them: 1 = home win, X = draw, 2 = away win, 1X / X2 / 12 = double chance, Under / Over = fewer or more goals than the line, Yes = both teams score, No = they don't both score. Example: "1 + Over" on the 2.5 line = home win AND 3 or more goals.
- The COMBINED price is calculated from how the picks go together (they are not simply multiplied), and is never better than placing them as separate bets.
- Picks that can never all win together, or where one already includes another, are not accepted. COMBINED bets are offered before kick-off only.
- All picks of a COMBINED selection must win. If the match is void, the whole COMBINED selection is void.

8. Cash out
- On open tickets you may be offered a cash out: an amount paid now instead of waiting for the result. It is based on the current odds, less {cashoutDeduction}.
- Cash out is not available on free-bet tickets, on tickets with picks from More markets, or while any selection is locked, suspended or has lost.
- The amount is checked again when you accept. If it went down or a price locked, you will be shown the new offer or asked to try later. A cash out cannot be undone.

9. Free bets and promotions
- A free bet must be used in full on one ticket before it expires.
- A free-bet ticket can have up to {freeBetMaxSelections} selections at odds of your choice (no minimum odds per selection) and needs {freeBetMinTotalOddsRule}. A free bet given with its own minimum odds needs at least those total odds.
- A winning free bet pays all of the net winnings (winnings minus the free bet stake); the free bet stake is not returned.
- If a free-bet ticket is void, the free bet is given back.
- {freeBetWithdrawalRule}

10. One losing match refund
- If your ticket has total odds above {refundMinOdds} and exactly ONE losing match (all the other matches won or were void), you get a refund.
- Refund = (total odds ÷ {refundDivisor}) ÷ the odds of the losing match. It is not multiplied by your stake.
- Example (divisor 25): total odds 100.00, losing match at 2.00: 100 ÷ 25 = 4, then 4 ÷ 2 = $2.00 refund.
- The refund is paid to your balance once every match on the ticket has finished. A COMBINED selection counts as one match; void matches count as 1.00.
- Applies to tickets staked at {refundMinStake} or more. Not available on free bets or cashed-out tickets. Largest refund: {refundMax}.

11. Bonus account and bonus tickets
- Bonuses go to your bonus account, not your main balance. Bonus money can only be used to place bonus tickets, and expires {bonusExpiry} after you receive it if it is not used.
- A bonus ticket needs at least {bonusMinSelections} and at most {bonusMaxSelections} selections, each at odds of {bonusMinOdds} or more, and total odds of at least {bonusMinTotalOdds}.
- If a bonus ticket wins, the winnings (without the bonus stake) go to your main balance and can be withdrawn. The most a bonus ticket can pay is {bonusMaxWin}.
- Bonus tickets can't be cashed out and don't count for the one losing match refund. If a bonus ticket is void, the bonus money goes back to your bonus account.

12. Deposit bonuses and wagering
- Some deposit bonuses have a wagering requirement, shown on the promotion (for example "Bet 3× the bonus"). Until you have staked that much on sportsbook tickets, winnings from your bonus tickets stay locked in your bonus account. When the requirement is met, the bonus and its winnings move to your main balance and can be withdrawn.
- Bonuses without a wagering requirement: winnings from a bonus ticket go straight to your main balance.
- Bonus money can only be used on sportsbook tickets, never on casino games. Casino games are played with your main balance only.
- Bonus money itself can't be withdrawn; it can only be staked on bonus tickets, all at once, and expires {bonusExpiry} after you receive it if it is not used.
- Asking for a withdrawal cancels your bonus balance, unused free bets and open tickets paid with bonus money or free bets. Winnings from free bets since your last withdrawal are taken back, and winnings from bonus tickets too if you withdraw within 10 hours of receiving a bonus or free bet.
- Your deposited money stays in your main balance and follows the normal withdrawal conditions.
- BetProStar applies these conditions fairly and consistently.
- Withdrawals: {withdrawalFeeRule}

13. Free spins
- Free spins are given for selected casino games (such as Aviator). Each spin is played at the value shown, and unused spins expire after {freeSpinExpiryDays} days.
- Winnings from free spins go to your bonus account (most per batch of free spins: {freeSpinMaxWin}).

14. Errors
- Bets placed on obviously wrong prices, or after the result was known, may be voided and the stake refunded.

15. Responsible gambling
- Only bet what you can afford to lose. Contact support if you want help or a break from betting.`;

/** Day names for the withdrawal days setting (0 = Sunday). */
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** "Monday, Wednesday and Friday", or "every day". */
export function withdrawalDaysText(days: readonly number[]): string {
  const list = [...new Set(days)].filter((d) => d >= 0 && d <= 6).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (list.length >= 7) return 'every day';
  const names = list.map((d) => WEEKDAY_NAMES[d]!);
  return names.length <= 1 ? (names[0] ?? 'no day') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The weekday (0 = Sunday) of a moment in a time zone. */
export function weekdayIn(timeZone: string, at: Date = new Date()): number {
  const short = at.toLocaleDateString('en-US', { weekday: 'short', timeZone });
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(short);
}

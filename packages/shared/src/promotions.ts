import { z } from 'zod';
import { formatUsd } from './commission';

/**
 * Promotion rules configured by staff, and the maths that turns them into rewards.
 * Money in US cents, percentages in basis points (1000 = 10%).
 */

const cents = z.number().int().min(0).max(100_000_000);
const bp = z.number().int().min(1).max(10_000);
/** Deposit bonuses can be big (e.g. 500%). */
const bigBp = z.number().int().min(1).max(100_000);
/** How many times the bonus must be bet before it is released (decimals allowed, e.g. 2.5). */
const wagering = z.number().min(0).max(50).optional();
/** Plain-text terms players read on the Promotions page. */
const terms = z.string().trim().max(2000).optional();

/* ---------------- who can get it (audience) ---------------- */

const days = z.number().int().min(1).max(3650);
/**
 * One condition a player must meet. A promotion's audience is a list of them: a player qualifies
 * only when they meet every one (an empty list = all customers). Periods count back from "now".
 */
export const audienceConditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('registered_within'), days }),
  z.object({ kind: z.literal('registered_before'), days }),
  z.object({ kind: z.literal('deposited'), minCents: cents.min(1), days: days.optional() }),
  z.object({ kind: z.literal('no_deposit') }),
  z.object({ kind: z.literal('tickets'), min: z.number().int().min(1).max(1_000_000), days: days.optional() }),
  z.object({ kind: z.literal('stakes'), minCents: cents.min(1), days: days.optional() }),
  z.object({ kind: z.literal('net_loss'), minCents: cents.min(1), days }),
  z.object({ kind: z.literal('inactive'), days }),
  z.object({ kind: z.literal('agent_customer') }),
  z.object({ kind: z.literal('no_agent') }),
  z.object({ kind: z.literal('country'), codes: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(50) }),
]);
export type AudienceCondition = z.infer<typeof audienceConditionSchema>;
export type AudienceKind = AudienceCondition['kind'];
export const AUDIENCE_KINDS: AudienceKind[] = ['registered_within', 'registered_before', 'deposited', 'no_deposit', 'tickets', 'stakes', 'net_loss', 'inactive', 'agent_customer', 'no_agent', 'country'];
export const audienceSchema = z
  .array(audienceConditionSchema)
  .max(11)
  .refine((a) => new Set(a.map((c) => c.kind)).size === a.length, 'Each condition can be used once')
  .refine((a) => !(a.some((c) => c.kind === 'agent_customer') && a.some((c) => c.kind === 'no_agent')), 'Choose either agent customers or players without an agent')
  .refine((a) => !(a.some((c) => c.kind === 'no_deposit') && a.some((c) => c.kind === 'deposited')), 'Choose either players who deposited or players who never deposited')
  .default([]);
export type Audience = AudienceCondition[];

/** Labels for the admin form, in the order shown. */
export const AUDIENCE_LABELS: Record<AudienceKind, string> = {
  registered_within: 'New players: registered in the last N days',
  registered_before: 'Loyal players: registered more than N days ago',
  deposited: 'Deposited at least $ (in the last N days, or ever)',
  no_deposit: 'Never deposited',
  tickets: 'Played at least N tickets (in the last N days, or ever)',
  stakes: 'Staked at least $ (in the last N days, or ever)',
  net_loss: 'Lost at least $ (net) in the last N days',
  inactive: 'Inactive: no ticket in the last N days',
  agent_customer: 'Customers who joined through an agent',
  no_agent: 'Customers who did not join through an agent',
  country: 'From these countries',
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const inDays = (d?: number) => (d ? ` in the last ${plural(d, 'day')}` : '');

/** "Players who … and …" in plain English (empty = all customers). */
export function describeAudience(a: Audience | undefined): string {
  if (!a || a.length === 0) return 'All customers';
  const parts = a.map((c) => {
    switch (c.kind) {
      case 'registered_within':
        return `registered in the last ${plural(c.days, 'day')}`;
      case 'registered_before':
        return `registered more than ${plural(c.days, 'day')} ago`;
      case 'deposited':
        return `deposited at least ${formatUsd(c.minCents)}${inDays(c.days)}`;
      case 'no_deposit':
        return 'have never deposited';
      case 'tickets':
        return `played at least ${plural(c.min, 'ticket')}${inDays(c.days)}`;
      case 'stakes':
        return `staked at least ${formatUsd(c.minCents)}${inDays(c.days)}`;
      case 'net_loss':
        return `lost at least ${formatUsd(c.minCents)}${inDays(c.days)}`;
      case 'inactive':
        return `have not played in the last ${plural(c.days, 'day')}`;
      case 'agent_customer':
        return 'joined through an agent';
      case 'no_agent':
        return 'did not join through an agent';
      case 'country':
        return `are from ${c.codes.join(', ')}`;
    }
  });
  return `Players who ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`}`;
}

/** How a reward is paid: real balance, or a free bet. */
const rewardSchema = z.object({
  reward: z.enum(['cash', 'free_bet']),
  /** Free bets only: minimum combined odds (× 1000) and days until it expires. */
  freeBetMinOddsMilli: z.number().int().min(1000).max(100_000).default(1000),
  freeBetExpiryDays: z.number().int().min(1).max(365).default(7),
  /** Who can get it (empty = all customers). */
  audience: audienceSchema,
  /** Cash rewards: bet this many times the bonus before it is released (0 = released at once). */
  wagering,
  terms,
});

/** How often one player can get a deposit bonus. */
export const DEPOSIT_FREQUENCIES = ['every', 'first', 'once', 'daily', 'weekly'] as const;
export type DepositFrequency = (typeof DEPOSIT_FREQUENCIES)[number];
export const DEPOSIT_FREQUENCY_LABELS: Record<DepositFrequency, string> = {
  every: 'Every deposit',
  first: 'First deposit only',
  once: 'Once per player',
  daily: 'Once a day per player',
  weekly: 'Once a week per player',
};

/**
 * One deposit bonus level: deposits from $ up to $ get this percentage (and cap) as bonus money,
 * or — for free-bet rewards — this many free-bet tickets of a fixed amount each.
 */
export const depositLevelSchema = z.object({
  fromCents: cents,
  /** 0 = no upper limit (only the top level). */
  toCents: cents,
  /** Bonus-money levels. */
  percentBp: z.number().int().min(0).max(100_000).default(0),
  /** Biggest bonus at this level (0 = no cap). */
  maxBonusCents: cents.default(0),
  /** Free-bet levels: number of free-bet tickets, and the stake of each ticket. */
  freeBets: z.number().int().min(0).max(50).default(0),
  freeBetCents: cents.default(0),
});
export type DepositLevel = z.infer<typeof depositLevelSchema>;

/** Levels must go up without gaps overlapping: each starts above the one before ends. */
export function depositLevelsProblem(levels: z.input<typeof depositLevelSchema>[], reward: 'cash' | 'free_bet' = 'cash'): string | null {
  const all = levels.map((l) => depositLevelSchema.parse(l));
  for (let i = 0; i < all.length; i++) {
    const l = all[i]!;
    if (reward === 'free_bet' && (l.freeBets < 1 || l.freeBetCents < 1)) return `Level ${i + 1}: set the number of free bets and the amount of each`;
    if (reward === 'cash' && l.percentBp < 1) return `Level ${i + 1}: set the bonus percentage`;
    if (l.toCents !== 0 && l.toCents < l.fromCents) return `Level ${i + 1}: "Up to" must be at least "From"`;
    if (l.toCents === 0 && i < levels.length - 1) return `Level ${i + 1}: only the last level can have no upper limit`;
    const next = levels[i + 1];
    if (next && next.fromCents <= l.toCents) return `Level ${i + 2} must start above ${formatUsd(l.toCents)} (where level ${i + 1} ends)`;
  }
  return null;
}

export const depositRulesSchema = rewardSchema.extend({
  /** Older promotions; `frequency` replaces it. */
  firstDepositOnly: z.boolean().default(false),
  frequency: z.enum(DEPOSIT_FREQUENCIES).optional(),
  percentBp: bigBp,
  /** Biggest bonus (0 = no cap). */
  maxBonusCents: cents,
  minDepositCents: cents.default(0),
  /** Deposits above this get no bonus (0 = no upper limit). */
  maxDepositCents: cents.default(0),
  /**
   * Bonus levels by deposit size (e.g. $1–$9.99 → 50%, $10–$49.99 → 100%, $50+ → 150%).
   * When set, they replace the single percentage, range and cap above.
   */
  levels: z.array(depositLevelSchema).max(10).optional(),
});

/** The deposit bonus's "how often" (older promotions used firstDepositOnly). */
export const depositFrequency = (r: Pick<DepositRules, 'frequency' | 'firstDepositOnly'>): DepositFrequency => r.frequency ?? (r.firstDepositOnly ? 'first' : 'every');

export const cashbackRulesSchema = rewardSchema.extend({
  period: z.enum(['daily', 'weekly']),
  percentBp: bp,
  minLossCents: cents.default(0),
  maxCashbackCents: cents.min(1),
});

export const bigFridayRulesSchema = rewardSchema.extend({
  minStakeCents: cents.min(1),
  mode: z.enum(['fixed', 'percent']),
  /** fixed mode */
  amountCents: cents.default(0),
  /** percent mode: % of the player's Friday stakes */
  percentBp: z.number().int().min(0).max(10_000).default(0),
  maxRewardCents: cents.min(1),
});

/**
 * A promotion players claim themselves (or staff give to everyone): reach the target between the
 * start and end of the promotion, press Claim, and receive the reward. Whatever is not used by
 * `useBy` is taken back automatically.
 */
export const OFFER_TARGETS = ['none', 'stakes', 'deposits', 'tickets'] as const;
export type OfferTarget = (typeof OFFER_TARGETS)[number];
export const offerRulesSchema = z
  .object({
    /** cash = paid to the bonus account; free_bet = a free bet */
    reward: z.enum(['cash', 'free_bet']),
    amountCents: cents.min(1),
    freeBetMinOddsMilli: z.number().int().min(1000).max(100_000).default(1000),
    /** What the player must do between the start and end to be able to claim. */
    target: z.enum(OFFER_TARGETS),
    /** Stakes or deposits in cents; tickets as a count. Ignored for 'none'. */
    targetValue: z.number().int().min(0).max(100_000_000).default(0),
    /** Unused rewards are taken back at this time (ISO date-time). */
    useBy: z.string().datetime({ offset: true }),
    /** Who can claim it (empty = all customers). */
    audience: audienceSchema,
    /** Promo code: players type it to claim (the offer is then not listed). Letters and digits. */
    code: z
      .string()
      .trim()
      .transform((c) => c.toUpperCase())
      .pipe(z.string().regex(/^[A-Z0-9]{3,20}$/, 'Use 3 to 20 letters or digits'))
      .optional(),
    /** Most players who can claim it in total (0 = no limit). */
    maxClaims: z.number().int().min(0).max(1_000_000).default(0),
    wagering,
    terms,
  })
  .refine((r) => r.target === 'none' || r.targetValue > 0, { message: 'Set the target amount', path: ['targetValue'] });
export type OfferRules = z.infer<typeof offerRulesSchema>;

/** The player's progress towards an offer's target (amount in cents, or ticket count). */
export const offerTargetText = (r: Pick<OfferRules, 'target' | 'targetValue'>) =>
  r.target === 'none' ? 'No target: just claim it' : r.target === 'stakes' ? `Bet ${formatUsd(r.targetValue)} in total` : r.target === 'deposits' ? `Deposit ${formatUsd(r.targetValue)} in total` : `Place ${r.targetValue} ticket${r.targetValue === 1 ? '' : 's'}`;

export type DepositRules = z.infer<typeof depositRulesSchema>;
export type CashbackRules = z.infer<typeof cashbackRulesSchema>;
export type BigFridayRules = z.infer<typeof bigFridayRulesSchema>;
export type PromotionType = 'deposit' | 'cashback' | 'big_friday' | 'offer';

export const PROMOTION_RULES = { deposit: depositRulesSchema, cashback: cashbackRulesSchema, big_friday: bigFridayRulesSchema, offer: offerRulesSchema } as const;

const pct = (b: number) => `${(b / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

/** Reward rounded down to the cent, never above the cap. */
export const percentCapped = (baseCents: number, percentBp: number, capCents: number) =>
  Math.max(0, Math.min(Math.floor((Math.max(0, baseCents) * percentBp) / 10_000), capCents));

/** The level a deposit falls in, or null if it is in none. */
export function depositLevelFor(levels: DepositLevel[], depositCents: number): DepositLevel | null {
  return levels.find((l) => depositCents >= l.fromCents && (l.toCents === 0 || depositCents <= l.toCents)) ?? null;
}

/** Free-bet deposit levels: how many free-bet tickets of what amount a deposit earns (null = none). */
export function depositFreeBets(r: DepositRules, depositCents: number, isFirstDeposit: boolean): { count: number; amountCents: number } | null {
  if (r.reward !== 'free_bet' || !r.levels?.length) return null;
  if (depositFrequency(r) === 'first' && !isFirstDeposit) return null;
  const level = depositLevelFor(r.levels, depositCents);
  return level && level.freeBets > 0 && level.freeBetCents > 0 ? { count: level.freeBets, amountCents: level.freeBetCents } : null;
}

export function depositBonus(r: DepositRules, depositCents: number, isFirstDeposit: boolean): number {
  if (depositFrequency(r) === 'first' && !isFirstDeposit) return 0;
  if (r.reward === 'free_bet' && r.levels?.some((l) => l.freeBets > 0)) {
    const fb = depositFreeBets(r, depositCents, isFirstDeposit);
    return fb ? fb.count * fb.amountCents : 0;
  }
  if (r.levels && r.levels.length > 0) {
    const level = depositLevelFor(r.levels, depositCents);
    return level ? percentCapped(depositCents, level.percentBp, level.maxBonusCents > 0 ? level.maxBonusCents : Number.MAX_SAFE_INTEGER) : 0;
  }
  if (depositCents < r.minDepositCents) return 0;
  if (r.maxDepositCents > 0 && depositCents > r.maxDepositCents) return 0;
  return percentCapped(depositCents, r.percentBp, r.maxBonusCents > 0 ? r.maxBonusCents : Number.MAX_SAFE_INTEGER);
}

/** A deposit bonus with a wagering requirement says so in its description. */
const wageringText = (r: { reward: 'cash' | 'free_bet'; wagering?: number }) =>
  r.reward === 'cash' && r.wagering && r.wagering > 0
    ? ` Bet ${r.wagering}× the bonus on sportsbook tickets before the bonus and its winnings can be withdrawn (not valid for casino games).`
    : '';

/** Net loss = stakes − what was paid back, on settled cash tickets. Nothing if the player won overall. */
export function cashbackAmount(r: CashbackRules, netLossCents: number): number {
  if (netLossCents <= 0 || netLossCents < r.minLossCents) return 0;
  return percentCapped(netLossCents, r.percentBp, r.maxCashbackCents);
}

export function bigFridayReward(r: BigFridayRules, fridayStakeCents: number): number {
  if (fridayStakeCents < r.minStakeCents) return 0;
  const raw = r.mode === 'fixed' ? r.amountCents : Math.floor((fridayStakeCents * r.percentBp) / 10_000);
  return Math.max(0, Math.min(raw, r.maxRewardCents));
}

const forWho = (a: Audience | undefined) => (a && a.length ? ` For: ${describeAudience(a).replace(/^Players who /, 'players who ')}.` : '');

const rewardText = (r: z.infer<typeof rewardSchema>) =>
  r.reward === 'cash'
    ? 'paid to your bonus account'
    : `as a free bet${r.freeBetMinOddsMilli > 1000 ? ` (min odds ${(r.freeBetMinOddsMilli / 1000).toFixed(2)})` : ''}, valid ${dayCount(r.freeBetExpiryDays)}`;

const dayCount = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** A deposit promotion's levels as a table for players: what you deposit → what you get, plus short notes. */
export interface PromotionLevelsView {
  rows: { deposit: string; reward: string }[];
  notes: string[];
}

export function promotionLevels(type: PromotionType, rules: unknown): PromotionLevelsView | null {
  if (type !== 'deposit') return null;
  const parsed = depositRulesSchema.safeParse(rules);
  if (!parsed.success) return null;
  const r = parsed.data;
  if (!r.levels?.length) return null;
  const freeBets = r.reward === 'free_bet' && r.levels.some((l) => l.freeBets > 0);
  const rows = r.levels.map((l) => ({
    deposit: l.toCents ? `${formatUsd(l.fromCents)} – ${formatUsd(l.toCents)}` : `${formatUsd(l.fromCents)} or more`,
    reward: freeBets
      ? `${l.freeBets} free bet${l.freeBets === 1 ? '' : 's'} of ${formatUsd(l.freeBetCents)}`
      : `${pct(l.percentBp)} bonus${l.maxBonusCents ? ` (up to ${formatUsd(l.maxBonusCents)})` : ''}`,
  }));
  const f = depositFrequency(r);
  const notes: string[] = [];
  notes.push(f === 'first' ? 'On your first deposit only' : f === 'once' ? 'Once per player' : f === 'daily' ? 'Once a day' : f === 'weekly' ? 'Once a week' : 'On every deposit');
  if (freeBets) {
    notes.push('To use a free bet, choose it on your bet slip: the stake is paid for you');
    if (r.freeBetMinOddsMilli > 1000) notes.push(`Minimum odds ${(r.freeBetMinOddsMilli / 1000).toFixed(2)}`);
    notes.push(`Free bets are valid for ${dayCount(r.freeBetExpiryDays)}`);
    notes.push('You keep the winnings; the free bet stake itself is not paid out');
  } else {
    notes.push(r.reward === 'cash' ? 'Paid to your bonus account' : rewardText(r));
  }
  if (r.audience?.length) notes.push(`For ${describeAudience(r.audience).replace(/^Players who /, 'players who ')}`);
  return { rows, notes };
}

/** Plain-English summary of a promotion's rules for players and staff. */
export function describePromotion(type: PromotionType, rules: unknown): string {
  switch (type) {
    case 'deposit': {
      const r = depositRulesSchema.parse(rules);
      const f = depositFrequency(r);
      const range = r.minDepositCents && r.maxDepositCents ? ` (deposits ${formatUsd(r.minDepositCents)}–${formatUsd(r.maxDepositCents)})` : r.minDepositCents ? ` (min deposit ${formatUsd(r.minDepositCents)})` : r.maxDepositCents ? ` (deposits up to ${formatUsd(r.maxDepositCents)})` : '';
      const often = f === 'once' ? ', once per player' : f === 'daily' ? ', once a day' : f === 'weekly' ? ', once a week' : '';
      if (r.reward === 'free_bet' && r.levels?.some((l) => l.freeBets > 0)) {
        const lv = r.levels
          .map((l) => `${l.toCents ? `${formatUsd(l.fromCents)}–${formatUsd(l.toCents)}` : `${formatUsd(l.fromCents)} or more`}: ${l.freeBets} free bet${l.freeBets === 1 ? '' : 's'} of ${formatUsd(l.freeBetCents)}`)
          .join('; ');
        const odds = r.freeBetMinOddsMilli > 1000 ? ` (min odds ${(r.freeBetMinOddsMilli / 1000).toFixed(2)})` : '';
        return `Free bets on your ${f === 'first' ? 'first ' : ''}deposit — ${lv}${often}. Choose a free bet on your bet slip to use one${odds}, valid ${dayCount(r.freeBetExpiryDays)}.${forWho(r.audience)}`;
      }
      if (r.levels && r.levels.length > 0) {
        const lv = r.levels
          .map((l) => `${l.toCents ? `${formatUsd(l.fromCents)}–${formatUsd(l.toCents)}` : `${formatUsd(l.fromCents)} or more`}: ${pct(l.percentBp)}${l.maxBonusCents ? ` (up to ${formatUsd(l.maxBonusCents)})` : ''}`)
          .join('; ');
        return `Bonus on your ${f === 'first' ? 'first ' : ''}deposit by level — ${lv}${often}, ${rewardText(r)}.${wageringText(r)}${forWho(r.audience)}`;
      }
      return `${pct(r.percentBp)} bonus on your ${f === 'first' ? 'first ' : ''}deposit${r.maxBonusCents ? ` up to ${formatUsd(r.maxBonusCents)}` : ''}${range}${often}, ${rewardText(r)}.${wageringText(r)}${forWho(r.audience)}`;
    }
    case 'cashback': {
      const r = cashbackRulesSchema.parse(rules);
      return `${pct(r.percentBp)} of your ${r.period === 'daily' ? 'daily' : 'weekly'} net losses back, up to ${formatUsd(r.maxCashbackCents)}${r.minLossCents ? ` (min loss ${formatUsd(r.minLossCents)})` : ''}, ${rewardText(r)}.${wageringText(r)}${forWho(r.audience)}`;
    }
    case 'big_friday': {
      const r = bigFridayRulesSchema.parse(rules);
      const what = r.mode === 'fixed' ? formatUsd(r.amountCents) : `${pct(r.percentBp)} of your Friday stakes (up to ${formatUsd(r.maxRewardCents)})`;
      return `Stake ${formatUsd(r.minStakeCents)} or more on Friday and get ${what}, ${rewardText(r)}.${wageringText(r)}${forWho(r.audience)}`;
    }
    case 'offer': {
      const r = offerRulesSchema.parse(rules);
      const what = r.reward === 'cash' ? `${formatUsd(r.amountCents)} in your bonus account` : `a ${formatUsd(r.amountCents)} free bet${r.freeBetMinOddsMilli > 1000 ? ` (min odds ${(r.freeBetMinOddsMilli / 1000).toFixed(2)})` : ''}`;
      const target = r.code
        ? `Enter code ${r.code}${r.target === 'none' ? '' : ` (${offerTargetText(r).replace(/^\w/, (x) => x.toLowerCase())} first)`} to get`
        : r.target === 'none'
          ? 'Claim'
          : `${offerTargetText(r)}, then claim`;
      return `${target} ${what}.${wageringText(r)}${forWho(r.audience)}${r.maxClaims ? ` Limited to the first ${r.maxClaims} players.` : ''} Use it by ${new Date(r.useBy).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' })} or it is taken back.`;
    }
  }
}

/* ---------------- free bets ---------------- */

// splitFreeBetWinnings lives in ./betting (small, browser-safe); re-exported here for existing imports.
export { splitFreeBetWinnings } from './betting';

/* ---------------- agent competitions ---------------- */

export const COMPETITION_METRICS = ['signups', 'first_deposits', 'deposit_volume', 'stake_volume', 'depositing_signups'] as const;
export type CompetitionMetric = (typeof COMPETITION_METRICS)[number];

export const METRIC_LABELS: Record<CompetitionMetric, string> = {
  signups: 'Verified sign-ups',
  first_deposits: 'Customers who made a first deposit',
  deposit_volume: 'Customers’ deposits ($)',
  stake_volume: 'Customers’ stakes ($)',
  depositing_signups: 'Sign-ups who deposited at least $…',
};

export const isMoneyMetric = (m: CompetitionMetric) => m === 'deposit_volume' || m === 'stake_volume';

export const competitionTiersSchema = z
  .array(z.object({ target: z.number().int().min(1).max(1_000_000_000), rewardCents: cents.min(1) }))
  .min(1)
  .max(5)
  .refine((t) => t.every((x, i) => i === 0 || x.target > t[i - 1]!.target), 'Targets must increase from one level to the next');

export type CompetitionTier = { target: number; rewardCents: number };

/** Tiers an agent has reached with this progress (each tier's bonus is paid once). */
export const reachedTiers = (tiers: CompetitionTier[], progress: number) => tiers.map((t, i) => ({ ...t, level: i + 1 })).filter((t) => progress >= t.target);

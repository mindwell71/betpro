import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, appSettings, casinoTransactions, desc, eq, gte, sql, users, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { SecretsService } from '../secrets/secrets.service';
import { InsufficientFunds, WalletService } from '../wallet/wallet.service';
import { FraudService } from '../fraud/fraud.service';
import { RewardsService } from '../rewards/rewards.module';
import { HZURA_BASE, HZURA_SANDBOX_BASE, HzuraClient, HzuraError, type GamePage, type HzuraProvider, type HzuraGame } from './hzura.client';

export const HZURA_FETCH = Symbol('HZURA_FETCH');

const PROVIDER = 'hzura';
/** Signed callbacks older or newer than this are refused (HZURA: 300 seconds). */
const SIGNATURE_WINDOW_S = 300;
const CATALOGUE_TTL_MS = process.env.NODE_ENV === 'test' ? 0 : 10 * 60_000;

/** Our id for a player at HZURA ("bps-123"); fixed forever, since HZURA registers it on first launch. */
export const hzuraPlayerId = (userId: number) => `bps-${userId}`;
const userIdOf = (playerId: unknown): number | null => {
  const m = typeof playerId === 'string' ? /^bps-(\d{1,10})$/.exec(playerId) : null;
  return m ? Number(m[1]) : null;
};

/** "12.50" → 1250. Amounts with more than 2 decimals keep only whole cents (fractions of a cent are dropped). */
export function amountToCents(v: unknown): number | null {
  const s = typeof v === 'number' ? (Number.isFinite(v) ? v.toFixed(8) : '') : typeof v === 'string' ? v.trim() : '';
  const m = /^(\d{1,12})(?:\.(\d{1,8}))?$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 100 + Number(((m[2] ?? '') + '00').slice(0, 2));
}
const centsToAmount = (c: number) => (c / 100).toFixed(2);

export type WalletOp = 'BALANCE' | 'DEBIT' | 'CREDIT' | 'ROLLBACK';
type Refusal = 'insufficient_balance' | 'player_blocked' | 'player_not_found' | 'invalid_request';
export type WalletAnswer = { status: 200; body: { balance: string; transaction_id?: string } } | { status: 400 | 401 | 403 | 404; body: { error: Refusal; message: string } };

const MESSAGES: Record<Refusal, string> = {
  insufficient_balance: 'Not enough money in the player balance',
  player_blocked: 'This player may not play right now',
  player_not_found: 'Unknown player',
  invalid_request: 'The request is not valid',
};
const refuse = (error: Refusal, status: 400 | 401 | 403 | 404 = 400): WalletAnswer => ({ status, body: { error, message: MESSAGES[error] } });

/**
 * Collections shown first in the casino lobby. HZURA has a crash category but no "fast games" one,
 * so both are also found by game name. `order` puts the best-known titles first (in that order).
 */
export const COLLECTIONS = {
  chicken: {
    label: 'Chicken Road games',
    category: null,
    categoryMatch: /^$a/, // never: by name only
    order: ['chicken road', 'chicken road 2', 'chicken road gold', 'chicken road bonus', 'chicken road 2 bonus', 'chicken road ice'],
    searches: ['Chicken Road'],
    match: /chicken\s*road/i,
  },
  crash: {
    label: 'Crash & flying games',
    category: 'CASINO/CRASH',
    categoryMatch: /crash/i,
    order: ['aviator', 'navigator', 'aviatrix', 'spaceman', 'jetx', 'rocketman', 'rocket', 'lucky jet', 'zeppelin', 'space xy', 'big bass crash', 'crash x', 'pilot', 'balloon', 'jetx3', 'f777 fighter', 'cash or crash'],
    searches: ['Aviator', 'Navigator', 'Aviatrix', 'Spaceman', 'JetX', 'Rocket', 'Lucky Jet', 'Zeppelin', 'Space XY', 'Crash', 'Pilot', 'Balloon', 'Fighter'],
    match: /aviat|navigator|spaceman|jet ?x|rocket|lucky jet|zeppelin|space ?xy|crash|pilot|balloon|fighter|fly|plane/i,
  },
  fast: {
    label: 'Fast games',
    category: null,
    categoryMatch: /instant|fast|arcade|mini/i,
    order: ['mines', 'plinko', 'dice', 'hilo', 'limbo', 'keno', 'goal', 'mini roulette', 'hotline', 'tower', 'coin flip', 'wheel'],
    searches: ['Mines', 'Plinko', 'Dice', 'Hilo', 'Hi-Lo', 'Limbo', 'Keno', 'Goal', 'Mini Roulette', 'Hotline', 'Tower', 'Coin', 'Wheel', 'Scratch'],
    match: /\bmines?\b|plinko|\bdice\b|hi-?lo|limbo|keno|\bgoal\b|mini roulette|hotline|tower|coin ?flip|\bwheel\b|scratch|instant|turbo games/i,
  },
  shows: {
    label: 'Game shows',
    category: null,
    categoryMatch: /show/i,
    order: ['crazy time', 'monopoly live', 'funky time', 'dream catcher', 'deal or no deal', 'lightning storm', 'crazy coin flip', 'sweet bonanza candyland', 'mega wheel', 'adventures beyond wonderland'],
    searches: ['Crazy Time', 'Monopoly', 'Funky Time', 'Dream Catcher', 'Deal or No Deal', 'Lightning Storm', 'Candyland', 'Mega Wheel', 'Wonderland', 'Game Show'],
    match: /crazy time|monopoly|funky time|dream catcher|deal or no deal|lightning storm|candyland|mega wheel|wonderland|game show|money wheel|wheel of fortune/i,
  },
  roulette: {
    label: 'Roulette',
    category: null,
    categoryMatch: /roulette/i,
    order: ['lightning roulette', 'immersive roulette', 'auto roulette', 'european roulette', 'american roulette', 'french roulette'],
    searches: ['Roulette'],
    match: /roulette/i,
  },
  blackjack: {
    label: 'Blackjack',
    category: null,
    categoryMatch: /blackjack/i,
    order: ['blackjack', 'infinite blackjack', 'lightning blackjack', 'speed blackjack'],
    searches: ['Blackjack', 'Black Jack', '21'],
    match: /black ?jack|\b21\b/i,
  },
  baccarat: {
    label: 'Baccarat',
    category: null,
    categoryMatch: /baccarat/i,
    order: ['baccarat', 'speed baccarat', 'lightning baccarat', 'golden wealth baccarat'],
    searches: ['Baccarat', 'Dragon Tiger'],
    match: /baccarat|dragon ?tiger/i,
  },
  poker: {
    label: 'Poker & cards',
    category: null,
    categoryMatch: /poker|card/i,
    order: ['casino hold\'em', 'three card poker', 'caribbean stud', 'texas hold\'em', 'teen patti', 'andar bahar', 'video poker'],
    searches: ['Poker', "Hold'em", 'Holdem', 'Teen Patti', 'Andar Bahar', 'Stud'],
    match: /poker|hold'?em|teen ?patti|andar ?bahar|\bstud\b|sic bo|casino war/i,
  },
  jackpots: {
    label: 'Jackpots',
    category: null,
    categoryMatch: /jackpot/i,
    order: [],
    searches: ['Jackpot', 'Mega Moolah', 'Divine Fortune'],
    match: /jackpot|mega moolah|divine fortune|hall of gods/i,
  },
  megaways: {
    label: 'Megaways',
    category: null,
    categoryMatch: /megaways/i,
    order: ['big bass bonanza megaways', 'bonanza megaways', 'gates of olympus megaways'],
    searches: ['Megaways'],
    match: /megaways/i,
  },
  fishing: {
    label: 'Fishing games',
    category: null,
    categoryMatch: /fish/i,
    order: ['big bass bonanza', 'fishing frenzy', 'fish hunter', 'ocean king'],
    searches: ['Fishing', 'Fish', 'Big Bass', 'Ocean King'],
    match: /fish|big bass|ocean king/i,
  },
  lottery: {
    label: 'Bingo & lottery',
    category: null,
    categoryMatch: /bingo|lotter|lotto/i,
    order: [],
    searches: ['Bingo', 'Lotto', 'Lottery'],
    match: /bingo|lott(o|ery)|lucky numbers?/i,
  },
} as const;
export type CollectionKey = keyof typeof COLLECTIONS;

/** Which collection a game belongs to (crash first), or null for everything else. */
export function collectionOf(g: Pick<HzuraGame, 'name' | 'category'>): 'chicken' | 'crash' | 'fast' | null {
  if (inCollection(g, 'chicken')) return 'chicken';
  if (inCollection(g, 'crash')) return 'crash';
  if (inCollection(g, 'fast')) return 'fast';
  return null;
}

/** Whether a game belongs in a collection, by HZURA's category or the game's name. */
function inCollection(g: Pick<HzuraGame, 'name' | 'category'>, key: CollectionKey): boolean {
  const spec = COLLECTIONS[key];
  return spec.categoryMatch.test(g.category ?? '') || spec.match.test(g.name);
}

/** A game in a collection's tab. Chicken Road, crash and fast games each go in one of the three only (in that order). */
export function belongsTo(g: Pick<HzuraGame, 'name' | 'category'>, key: CollectionKey): boolean {
  return key === 'chicken' || key === 'crash' || key === 'fast' ? collectionOf(g) === key : inCollection(g, key);
}

/** A phone number as shown to other players: first 3 and last 3 digits (263***533). */
export function maskWinner(phone: string): string {
  const d = phone.replace(/\D/g, '');
  return d.length < 7 ? '***' : `${d.slice(0, 3)}***${d.slice(-3)}`;
}

/** Games kept off the site entirely: not listed, not found by search, cannot be opened. Spribe's Aviator: the site uses Aviator Studio's. */
export const HIDDEN_GAME_IDS = new Set(['spb-aviator']);
export const isHiddenGame = (gameId: string | null | undefined) => Boolean(gameId && HIDDEN_GAME_IDS.has(gameId.toLowerCase()));

/** Games with their own button on the site. Aviator is Aviator Studio's (provider AVR). */
export const FEATURED = {
  aviator: { search: 'Aviator', provider: /^AVR\b|aviator studio/i, exact: /^aviator$/i, loose: /aviator/i },
  navigator: { search: 'Navigator', provider: null, exact: /^navigator$/i, loose: /navigator/i },
} as const;
export type FeaturedGame = keyof typeof FEATURED;

/**
 * Which catalogue game a site button opens: an exact name before a longer one ("Navigator Deluxe"),
 * and, among those, one with a picture first, so the button shows the game's own picture.
 */
export function pickFeatured<G extends { name: string; image: string | null; providerId: string; providerName: string }>(games: G[], key: FeaturedGame): G | null {
  const spec = FEATURED[key];
  const ok = games.filter((g) => !spec.provider || spec.provider.test(`${g.providerId} ${g.providerName}`));
  const exact = ok.filter((g) => spec.exact.test(g.name.trim()));
  const loose = ok.filter((g) => spec.loose.test(g.name));
  return exact.find((g) => g.image) ?? exact[0] ?? loose.find((g) => g.image) ?? loose[0] ?? null;
}

/** Casino limits the owner sets: the biggest bet allowed on Aviator (0 = no limit). */
export interface CasinoLimits {
  aviatorMaxBetCents: number;
}
const LIMITS_KEY = 'casino_limits';
/** HZURA game ids look like "AVR-aviator" (Aviator Studio) or "SPB-aviator" (Spribe): any Aviator. */
export const isAviatorGame = (gameId: string | null) => Boolean(gameId && /(^|[-_:])aviator($|[-_])/i.test(gameId));

@Injectable()
export class CasinoService {
  private readonly logger = new Logger(CasinoService.name);
  private limitsCache: { at: number; value: CasinoLimits } | null = null;
  private providersCache: { at: number; value: HzuraProvider[] } | null = null;
  private readonly gamesCache = new Map<string, { at: number; value: GamePage }>();
  /** The account the cached catalogue came from; switching key or Sandbox/Live empties the cache. */
  private cacheAccount = '';

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SecretsService) private readonly secrets: SecretsService,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(FraudService) private readonly fraud: FraudService,
    @Inject(RewardsService) private readonly rewards: RewardsService,
    @Inject(HZURA_FETCH) private readonly fetchFn: typeof fetch,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** The currency players play in (HZURA fixes it per player on the first launch). */
  get currency(): string {
    return this.secrets.get('HZURA_CURRENCY') || 'USD';
  }

  client(): HzuraClient | null {
    const key = this.secrets.get('HZURA_API_KEY');
    if (!key) return null;
    const base = this.config.NODE_ENV === 'test' && this.config.HZURA_BASE_URL ? this.config.HZURA_BASE_URL : this.secrets.get('HZURA_MODE') === 'sandbox' ? HZURA_SANDBOX_BASE : HZURA_BASE;
    const account = `${base}|${key}`;
    if (account !== this.cacheAccount) {
      this.cacheAccount = account;
      this.providersCache = null;
      this.gamesCache.clear();
    }
    return new HzuraClient(key, this.fetchFn, base);
  }

  /** What the casino page needs to know: whether games can be listed, and real-money play is ready. */
  status() {
    return { available: this.client() !== null, realMoney: this.client() !== null && !!this.secrets.get('HZURA_SIGNING_SECRET'), currency: this.currency };
  }

  /* ---------------- catalogue ---------------- */

  async providers(): Promise<HzuraProvider[]> {
    const c = this.client();
    if (!c) return [];
    if (this.providersCache && Date.now() - this.providersCache.at < CATALOGUE_TTL_MS) return this.providersCache.value;
    const value = (await c.providers()).sort((a, b) => a.name.localeCompare(b.name));
    this.providersCache = { at: Date.now(), value };
    return value;
  }

  async games(q: { provider?: string; category?: string; search?: string; page?: number; device?: 'desktop' | 'mobile' }): Promise<GamePage> {
    const c = this.client();
    if (!c) return { games: [], page: 1, totalPages: 1, total: 0 };
    const query = { provider: q.provider, category: q.category, search: q.search, page: q.page ?? 1, limit: 48, currency: this.currency, device: q.device };
    const key = JSON.stringify(query);
    const hit = this.gamesCache.get(key);
    if (hit && Date.now() - hit.at < CATALOGUE_TTL_MS) return hit.value;
    const raw = await c.games(query);
    // Hidden games never reach the site (lobby, search, collections, buttons).
    const kept = raw.games.filter((g) => !isHiddenGame(g.id));
    const value = { ...raw, games: kept, total: Math.max(0, raw.total - (raw.games.length - kept.length)) };
    if (this.gamesCache.size > 500) this.gamesCache.clear();
    this.gamesCache.set(key, { at: Date.now(), value });
    return value;
  }

  /**
   * Aviator Studio's Aviator from the HZURA catalogue (for the Aviator button), with the picture HZURA
   * supplies for it. Null until HZURA is connected or if the game is not on the account.
   */
  /**
   * A lobby collection (crash & flying games, fast games), best-known titles first. Built from
   * HZURA's crash category and searches by name; cached with the rest of the catalogue.
   */
  async collection(key: CollectionKey, device?: 'desktop' | 'mobile'): Promise<HzuraGame[]> {
    if (!this.client()) return [];
    const spec = COLLECTIONS[key];
    const pages: Promise<GamePage>[] = [];
    if (spec.category) for (const page of [1, 2, 3]) pages.push(this.games({ category: spec.category, page, device }));
    for (const search of spec.searches) pages.push(this.games({ search, device }));
    const found = new Map<string, HzuraGame>();
    for (const r of await Promise.allSettled(pages))
      if (r.status === 'fulfilled') for (const g of r.value.games) if (!found.has(g.id) && belongsTo(g, key)) found.set(g.id, g);
    const rank = (g: HzuraGame) => {
      const n = g.name.toLowerCase().trim();
      const exact = (spec.order as readonly string[]).indexOf(n);
      if (exact >= 0) return exact;
      const part = (spec.order as readonly string[]).findIndex((o) => n.includes(o));
      return part >= 0 ? spec.order.length + part : 1000;
    };
    return [...found.values()].sort((a, b) => rank(a) - rank(b) || (a.popularity ?? 1e9) - (b.popularity ?? 1e9) || a.name.localeCompare(b.name));
  }

  /**
   * Real casino wins of the last 24 hours, newest first, for the lobby's winners strip. Numbers are
   * masked (263***533); nothing is shown when nobody has won.
   */
  async recentWins(): Promise<{ player: string; amountCents: number }[]> {
    const rows = await this.db
      .select({ phone: users.phone, cents: casinoTransactions.amountCents })
      .from(casinoTransactions)
      .innerJoin(users, eq(users.id, casinoTransactions.userId))
      .where(and(eq(casinoTransactions.operation, 'credit'), eq(casinoTransactions.status, 'applied'), gte(casinoTransactions.amountCents, 1), gte(casinoTransactions.createdAt, sql`now() - interval '24 hours'`)))
      .orderBy(desc(casinoTransactions.createdAt))
      .limit(10);
    return rows.map((r) => ({ player: maskWinner(r.phone), amountCents: Number(r.cents) }));
  }

  async aviator(): Promise<HzuraGame | null> {
    return this.featured('aviator');
  }

  /**
   * A game behind one of the site's game buttons: Aviator (Aviator Studio's only) or Navigator (from
   * whichever provider has it). An exact name wins over a longer one ("Navigator Deluxe").
   */
  async featured(key: FeaturedGame): Promise<HzuraGame | null> {
    if (!this.client()) return null;
    try {
      const { games } = await this.games({ search: FEATURED[key].search });
      return pickFeatured(games, key);
    } catch {
      return null;
    }
  }

  /** Opens a game: demo for anyone (no money), real money for a logged-in, active player. */
  async launch(gameId: string, input: { mode: 'real' | 'demo'; device: 'desktop' | 'mobile'; userId: number | null; returnUrl: string }): Promise<{ url: string }> {
    const c = this.client();
    if (!c) throw new HzuraError('Casino games are not available yet.', 503, 'not_configured');
    if (isHiddenGame(gameId)) throw new HzuraError('This game is not available.', 404, 'not_found');
    if (input.mode === 'real') {
      if (!input.userId) throw new HzuraError('Log in to play for real money.', 401, 'login');
      if (!this.secrets.get('HZURA_SIGNING_SECRET')) throw new HzuraError('Real-money casino games are not available yet. Try the demo.', 503, 'not_configured');
      const [u] = await this.db.select({ status: users.status, fullName: users.fullName }).from(users).where(eq(users.id, input.userId));
      if (u?.status !== 'active') throw new HzuraError('Your account must be verified before you can play.', 403, 'not_active');
      if (await this.fraud.isFrozen(input.userId)) throw new HzuraError('Your account is on hold. Please contact support.', 403, 'frozen');
      const url = await c.launch(gameId, {
        player_id: hzuraPlayerId(input.userId),
        currency: this.currency,
        device: input.device,
        mode: 'real',
        display_name: `Player ${input.userId}`,
        return_url: input.returnUrl,
      });
      return { url };
    }
    // Demo: HZURA still needs a player id; one shared id never touches anyone's money.
    const url = await c.launch(gameId, { player_id: 'bps-demo', device: input.device, mode: 'demo', return_url: input.returnUrl });
    return { url };
  }

  /* ---------------- seamless wallet (HZURA calls us) ---------------- */

  /** Checks HZURA's signature: HMAC-SHA256 of "{timestamp}.{raw body}" with our signing secret, lowercase hex. */
  verifySignature(raw: Buffer | string | undefined, timestamp: unknown, signature: unknown): boolean {
    const secret = this.secrets.get('HZURA_SIGNING_SECRET');
    if (!secret || !raw || typeof timestamp !== 'string' || typeof signature !== 'string') return false;
    if (!/^\d{9,11}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > SIGNATURE_WINDOW_S) return false;
    const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex');
    const given = signature.trim().toLowerCase();
    return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  }

  async walletCall(body: unknown): Promise<WalletAnswer> {
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const op = typeof b.operation === 'string' ? (b.operation.toUpperCase() as WalletOp) : null;
    const userId = userIdOf(b.player_id);
    if (!op || !['BALANCE', 'DEBIT', 'CREDIT', 'ROLLBACK'].includes(op)) return refuse('invalid_request');
    if (userId === null) return refuse('player_not_found', 404);
    const [u] = await this.db.select({ id: users.id, status: users.status }).from(users).where(eq(users.id, userId));
    if (!u) return refuse('player_not_found', 404);
    if (op === 'BALANCE') return this.ok(userId);

    const txnId = typeof b.transaction_id === 'string' && b.transaction_id.length <= 128 ? b.transaction_id : typeof b.transaction_id === 'number' ? String(b.transaction_id) : null;
    const cents = amountToCents(b.amount);
    if (!txnId || cents === null) {
      // CREDIT and ROLLBACK must never be refused (HZURA retries them); a malformed one is logged for staff.
      if (op !== 'DEBIT') this.logger.error(`HZURA ${op} without a valid transaction id or amount: ${JSON.stringify(b).slice(0, 500)}`);
      return refuse('invalid_request');
    }
    const currency = typeof b.currency === 'string' ? b.currency.toUpperCase().slice(0, 8) : this.currency;
    if (currency !== this.currency) {
      if (op === 'DEBIT') return refuse('invalid_request');
      this.logger.error(`HZURA ${op} ${txnId} in ${currency}, but players play in ${this.currency}; applied as ${this.currency}`);
    }
    const common = {
      provider: PROVIDER,
      txnId,
      userId,
      amountCents: cents,
      currency,
      reason: typeof b.reason === 'string' ? b.reason.slice(0, 20) : null,
      roundId: typeof b.round_id === 'string' || typeof b.round_id === 'number' ? String(b.round_id).slice(0, 128) : null,
      gameId: typeof b.game_id === 'string' ? b.game_id.slice(0, 128) : null,
    };

    // A repeat of a call we already answered: same answer, no money moved.
    const [seen] = await this.db.select().from(casinoTransactions).where(and(eq(casinoTransactions.provider, PROVIDER), eq(casinoTransactions.txnId, txnId)));
    if (seen) {
      if (seen.status === 'refused') return refuse((seen.error as Refusal) ?? 'invalid_request');
      return this.ok(userId, seen.id);
    }

    if (op === 'DEBIT') return this.debit(common, u.status);
    if (op === 'CREDIT') return this.credit(common);
    const ref = typeof b.reference_transaction_id === 'string' || typeof b.reference_transaction_id === 'number' ? String(b.reference_transaction_id).slice(0, 128) : null;
    return this.rollback(common, ref);
  }

  private async ok(userId: number, ourId?: number): Promise<WalletAnswer> {
    const balance = centsToAmount(Math.max(0, await this.wallet.balanceCents(userId)));
    return { status: 200, body: ourId === undefined ? { balance } : { balance, transaction_id: `bps-${ourId}` } };
  }

  /**
   * A player's casino bets, one row per game round: the game, what was staked, won and refunded,
   * and the result. Refunds that only name the bet they undo are joined to that bet's round.
   */
  async history(userId: number, page: number, pageSize: number) {
    const off = (page - 1) * pageSize;
    const rows = await this.db.execute<Record<string, string | null>>(sql`
      with t as (
        select coalesce(c.round_id, r.round_id, r.txn_id, c.txn_id) as round, c.*
        from casino_transactions c
        left join casino_transactions r on r.provider = c.provider and r.txn_id = c.ref_txn_id
        where c.user_id = ${userId}
      )
      select round,
        max(game_id) as game_id,
        min(created_at) as started_at,
        max(created_at) as last_at,
        coalesce(sum(amount_cents) filter (where operation = 'debit' and status = 'applied'), 0) as stake,
        coalesce(sum(amount_cents) filter (where operation = 'credit' and status = 'applied'), 0) as win,
        coalesce(sum(amount_cents) filter (where operation = 'rollback' and status = 'applied'), 0) as refund,
        bool_or(operation = 'debit' and status = 'refused') as refused
      from t group by round order by max(id) desc limit ${pageSize} offset ${off}`);
    const [cnt] = await this.db.execute<{ n: string }>(sql`
      select count(distinct coalesce(c.round_id, r.round_id, r.txn_id, c.txn_id)) as n
      from casino_transactions c left join casino_transactions r on r.provider = c.provider and r.txn_id = c.ref_txn_id
      where c.user_id = ${userId}`);
    const data = rows.map((r) => {
      const stake = Number(r.stake ?? 0);
      const win = Number(r.win ?? 0);
      const refund = Number(r.refund ?? 0);
      const result = stake === 0 && r.refused ? 'refused' : refund >= stake && stake > 0 && win === 0 ? 'refunded' : win > 0 ? 'won' : 'lost';
      return {
        round: String(r.round),
        game: gameName(String(r.game_id ?? '?')),
        gameId: r.game_id,
        stakeCents: stake,
        winCents: win,
        refundCents: refund,
        /** Won minus staked (refunds count as given back). */
        netCents: win + refund - stake,
        result,
        at: new Date(String(r.started_at)).toISOString(),
      };
    });
    return { data, total: Number(cnt?.n ?? 0), page, pageSize };
  }

  async limits(): Promise<CasinoLimits> {
    if (this.limitsCache && Date.now() - this.limitsCache.at < 30_000) return this.limitsCache.value;
    const [row] = await this.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, LIMITS_KEY));
    const v = (row?.value ?? {}) as Partial<CasinoLimits>;
    const value = { aviatorMaxBetCents: Number.isInteger(v.aviatorMaxBetCents) && v.aviatorMaxBetCents! > 0 ? v.aviatorMaxBetCents! : 0 };
    this.limitsCache = { at: Date.now(), value };
    return value;
  }

  async setLimits(v: CasinoLimits, adminId: number): Promise<CasinoLimits> {
    await this.db
      .insert(appSettings)
      .values({ key: LIMITS_KEY, value: v, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: v, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.limitsCache = null;
    return this.limits();
  }

  /** Records a call we refused, so a repeat gets the same refusal. */
  private async recordRefusal(c: CallRow, operation: 'debit', error: Refusal): Promise<WalletAnswer> {
    await this.db
      .insert(casinoTransactions)
      .values({ ...c, operation, status: 'refused', error })
      .onConflictDoNothing();
    return refuse(error);
  }

  private async debit(c: CallRow, userStatus: string): Promise<WalletAnswer> {
    // A refund (rollback) for this bet already came in: the bet must not be taken late.
    const [refunded] = await this.db.select({ id: casinoTransactions.id }).from(casinoTransactions).where(and(eq(casinoTransactions.provider, PROVIDER), eq(casinoTransactions.refTxnId, c.txnId)));
    if (refunded) return this.recordRefusal(c, 'debit', 'invalid_request');
    if (userStatus !== 'active' || (await this.fraud.isFrozen(c.userId))) return this.recordRefusal(c, 'debit', 'player_blocked');
    // Aviator: bets above the owner's maximum are refused before the round (the game shows "The bet is refused").
    const { aviatorMaxBetCents } = await this.limits();
    if (aviatorMaxBetCents > 0 && c.amountCents > aviatorMaxBetCents && isAviatorGame(c.gameId)) return this.recordRefusal(c, 'debit', 'invalid_request');
    try {
      const id = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(casinoTransactions)
          .values({ ...c, operation: 'debit', status: c.amountCents > 0 ? 'applied' : 'noop' })
          .onConflictDoNothing()
          .returning({ id: casinoTransactions.id });
        if (!row) return null; // answered by a parallel copy of this call
        if (c.amountCents > 0)
          await this.wallet.post(tx, {
            kind: 'casino_bet',
            reference: `casino:hzura:${c.txnId}`,
            description: `Casino bet${c.gameId ? ` (${c.gameId})` : ''}`,
            legs: [
              { accountId: await this.wallet.playerAccountId(c.userId, tx), amountCents: -c.amountCents },
              { accountId: await this.wallet.systemAccountId('casino', tx), amountCents: c.amountCents },
            ],
          });
        return row.id;
      });
      if (id === null) return this.walletCall({ operation: 'DEBIT', player_id: hzuraPlayerId(c.userId), transaction_id: c.txnId, amount: centsToAmount(c.amountCents), currency: c.currency });
      // A casino bet counts for the daily streak like a ticket (never delays or fails the bet).
      void this.rewards.onRealMoneyBet(c.userId, c.amountCents);
      return this.ok(c.userId, id);
    } catch (err) {
      // Not enough money, or money from deposits still being checked (the ledger hook refuses those for casino games).
      if (err instanceof InsufficientFunds || (err as { response?: { reason?: string } })?.response?.reason === 'unverified_funds') return this.recordRefusal(c, 'debit', 'insufficient_balance');
      throw err;
    }
  }

  private async credit(c: CallRow): Promise<WalletAnswer> {
    const id = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(casinoTransactions)
        .values({ ...c, operation: 'credit', status: c.amountCents > 0 ? 'applied' : 'noop' })
        .onConflictDoNothing()
        .returning({ id: casinoTransactions.id });
      if (!row) return null;
      if (c.amountCents > 0)
        await this.wallet.post(tx, {
          kind: 'casino_win',
          reference: `casino:hzura:${c.txnId}`,
          description: `Casino win${c.gameId ? ` (${c.gameId})` : ''}`,
          legs: [
            { accountId: await this.wallet.systemAccountId('casino', tx), amountCents: -c.amountCents },
            { accountId: await this.wallet.playerAccountId(c.userId, tx), amountCents: c.amountCents },
          ],
        });
      return row.id;
    });
    if (id === null) {
      const [seen] = await this.db.select({ id: casinoTransactions.id }).from(casinoTransactions).where(and(eq(casinoTransactions.provider, PROVIDER), eq(casinoTransactions.txnId, c.txnId)));
      return this.ok(c.userId, seen?.id);
    }
    return this.ok(c.userId, id);
  }

  /** Refunds the bet named in reference_transaction_id, once. Unknown or already refunded: no money moves. */
  private async rollback(c: CallRow, refTxnId: string | null): Promise<WalletAnswer> {
    const id = await this.db.transaction(async (tx) => {
      const bet = refTxnId
        ? (await tx.select().from(casinoTransactions).where(and(eq(casinoTransactions.provider, PROVIDER), eq(casinoTransactions.txnId, refTxnId), eq(casinoTransactions.operation, 'debit'))).for('update'))[0]
        : undefined;
      const refundable = bet && bet.status === 'applied' && !bet.rolledBack && bet.userId === c.userId && bet.amountCents > 0;
      const [row] = await tx
        .insert(casinoTransactions)
        .values({ ...c, operation: 'rollback', refTxnId, amountCents: refundable ? bet.amountCents : c.amountCents, status: refundable ? 'applied' : 'noop' })
        .onConflictDoNothing()
        .returning({ id: casinoTransactions.id });
      if (!row) return null;
      if (refundable) {
        await tx.update(casinoTransactions).set({ rolledBack: true }).where(eq(casinoTransactions.id, bet.id));
        await this.wallet.post(tx, {
          kind: 'casino_refund',
          reference: `casino:hzura:${c.txnId}`,
          description: `Casino bet refunded${c.gameId ? ` (${c.gameId})` : ''}`,
          legs: [
            { accountId: await this.wallet.systemAccountId('casino', tx), amountCents: -bet.amountCents },
            { accountId: await this.wallet.playerAccountId(c.userId, tx), amountCents: bet.amountCents },
          ],
        });
      }
      return row.id;
    });
    if (id === null) {
      const [seen] = await this.db.select({ id: casinoTransactions.id }).from(casinoTransactions).where(and(eq(casinoTransactions.provider, PROVIDER), eq(casinoTransactions.txnId, c.txnId)));
      return this.ok(c.userId, seen?.id);
    }
    return this.ok(c.userId, id);
  }

  /* ---------------- staff ---------------- */

  async test(): Promise<{ ok: boolean; message: string }> {
    const c = this.client();
    if (!c) return { ok: false, message: 'Enter the HZURA API key first.' };
    try {
      const list = await c.providers();
      const secret = this.secrets.get('HZURA_SIGNING_SECRET');
      return { ok: true, message: `Connected: ${list.length} game providers available.${secret ? '' : ' Add the wallet signing secret to allow real-money play.'}` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'HZURA could not be reached' };
    }
  }

  /** Admin report: bets, wins, refunds and profit, today / 7 days / 30 days, plus the latest movements. */
  async report() {
    const totals = async (days: number) => {
      const [r] = await this.db.execute<{ bets: string; wins: string; refunds: string; players: string; n: string }>(sql`
        select
          coalesce(sum(amount_cents) filter (where operation = 'debit' and status = 'applied'), 0) as bets,
          coalesce(sum(amount_cents) filter (where operation = 'credit' and status = 'applied'), 0) as wins,
          coalesce(sum(amount_cents) filter (where operation = 'rollback' and status = 'applied'), 0) as refunds,
          count(distinct user_id) filter (where operation = 'debit' and status = 'applied') as players,
          count(*) filter (where operation = 'debit' and status = 'applied') as n
        from casino_transactions
        where created_at >= ${days === 0 ? sql`date_trunc('day', now())` : sql`now() - make_interval(days => ${days})`}`);
      const bets = Number(r?.bets ?? 0);
      const wins = Number(r?.wins ?? 0);
      const refunds = Number(r?.refunds ?? 0);
      return { betsCents: bets, winsCents: wins, refundsCents: refunds, profitCents: bets - refunds - wins, players: Number(r?.players ?? 0), bets: Number(r?.n ?? 0) };
    };
    const latest = await this.db
      .select({
        id: casinoTransactions.id,
        userId: casinoTransactions.userId,
        phone: users.phone,
        operation: casinoTransactions.operation,
        reason: casinoTransactions.reason,
        amountCents: casinoTransactions.amountCents,
        status: casinoTransactions.status,
        error: casinoTransactions.error,
        gameId: casinoTransactions.gameId,
        roundId: casinoTransactions.roundId,
        createdAt: casinoTransactions.createdAt,
      })
      .from(casinoTransactions)
      .innerJoin(users, eq(users.id, casinoTransactions.userId))
      .where(gte(casinoTransactions.createdAt, sql`now() - interval '30 days'`))
      .orderBy(desc(casinoTransactions.id))
      .limit(100);
    return { status: this.status(), today: await totals(0), week: await totals(7), month: await totals(30), latest: latest.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })) };
  }

  /**
   * The casino dashboard for one period (null = all time): profit and margin, activity, a profit
   * chart, results by provider and by game, top players and biggest winners, who is playing now.
   * Profit = bets − wins − refunds, counted only on movements that really changed a balance.
   */
  async dashboard(from: Date | null, to: Date | null, timeZone: string) {
    const when = sql`${from ? sql`t.created_at >= ${from.toISOString()}` : sql`true`} and ${to ? sql`t.created_at < ${to.toISOString()}` : sql`true`}`;
    const n = (v: unknown) => Number(v ?? 0);
    const money = sql`
      coalesce(sum(t.amount_cents) filter (where t.operation = 'debit' and t.status = 'applied'), 0) as bets,
      coalesce(sum(t.amount_cents) filter (where t.operation = 'credit' and t.status = 'applied'), 0) as wins,
      coalesce(sum(t.amount_cents) filter (where t.operation = 'rollback' and t.status = 'applied'), 0) as refunds,
      count(*) filter (where t.operation = 'debit' and t.status = 'applied') as n_bets,
      count(distinct t.user_id) filter (where t.operation = 'debit' and t.status = 'applied') as players`;
    const result = (r: Record<string, unknown>) => {
      const bets = n(r.bets);
      const wins = n(r.wins);
      const refunds = n(r.refunds);
      const profit = bets - refunds - wins;
      const staked = bets - refunds;
      return { betsCents: bets, winsCents: wins, refundsCents: refunds, profitCents: profit, marginPct: staked > 0 ? Math.round((profit / staked) * 1000) / 10 : null, bets: n(r.n_bets), players: n(r.players) };
    };

    const [totals] = await this.db.execute<Record<string, unknown>>(sql`
      select ${money},
        count(distinct coalesce(t.round_id, t.txn_id)) filter (where t.operation = 'debit' and t.status = 'applied') as rounds,
        coalesce(max(t.amount_cents) filter (where t.operation = 'credit' and t.status = 'applied'), 0) as biggest_win,
        count(*) filter (where t.operation = 'debit' and t.status = 'refused') as refused,
        count(*) filter (where t.operation = 'debit' and t.status = 'refused' and t.error = 'insufficient_balance') as refused_balance,
        count(*) filter (where t.operation = 'rollback' and t.status = 'applied') as rollbacks
      from casino_transactions t where ${when}`);
    const [fresh] = await this.db.execute<{ c: string }>(sql`
      select count(*) as c from (
        select user_id, min(created_at) as first_at from casino_transactions
        where operation = 'debit' and status = 'applied' group by user_id
      ) f where ${from ? sql`f.first_at >= ${from.toISOString()}` : sql`true`} and ${to ? sql`f.first_at < ${to.toISOString()}` : sql`true`}`);
    const [now] = await this.db.execute<{ c: string }>(sql`
      select count(distinct user_id) as c from casino_transactions where created_at >= now() - interval '15 minutes' and status = 'applied'`);

    // Chart: by day for up to two months, by month for longer periods and all time.
    const days = from && to ? (to.getTime() - from.getTime()) / 86_400_000 : Infinity;
    const unit = days <= 62 ? 'day' : 'month';
    const bucket = unit === 'day' ? sql`to_char(t.created_at at time zone ${timeZone}, 'YYYY-MM-DD')` : sql`to_char(t.created_at at time zone ${timeZone}, 'YYYY-MM')`;
    const chart = await this.db.execute<Record<string, unknown>>(sql`
      select ${bucket} as bucket, ${money} from casino_transactions t where ${when} group by 1 order by 1`);

    const byProvider = await this.db.execute<Record<string, unknown>>(sql`
      select split_part(coalesce(t.game_id, '?'), '-', 1) as provider, ${money}
      from casino_transactions t where ${when} group by 1 order by bets desc limit 30`);
    const byGame = await this.db.execute<Record<string, unknown>>(sql`
      select coalesce(t.game_id, '?') as game, ${money}
      from casino_transactions t where ${when} group by 1 order by bets desc limit 20`);
    const players = await this.db.execute<Record<string, unknown>>(sql`
      select t.user_id, u.phone, u.full_name, ${money}, max(t.created_at) as last_at
      from casino_transactions t join users u on u.id = t.user_id where ${when}
      group by t.user_id, u.phone, u.full_name`);
    const winsTop = await this.db.execute<Record<string, unknown>>(sql`
      select t.id, t.user_id, u.phone, u.full_name, t.amount_cents, t.game_id, t.created_at
      from casino_transactions t join users u on u.id = t.user_id
      where ${when} and t.operation = 'credit' and t.status = 'applied' and t.amount_cents > 0
      order by t.amount_cents desc limit 10`);

    // Provider names from the catalogue (cached); the id when HZURA cannot be reached.
    const names = new Map<string, string>();
    try {
      for (const p of await this.providers()) names.set(p.id.toLowerCase(), p.name);
    } catch {
      /* names are a nicety */
    }
    const player = (r: Record<string, unknown>) => ({
      userId: n(r.user_id),
      phone: String(r.phone),
      name: r.full_name ? String(r.full_name) : null,
    });
    const playerRows = players.map((r) => ({ ...player(r), ...result(r), lastAt: new Date(String(r.last_at)).toISOString() }));
    return {
      status: this.status(),
      totals: {
        ...result(totals ?? {}),
        rounds: n(totals?.rounds),
        averageBetCents: n(totals?.n_bets) > 0 ? Math.round(n(totals?.bets) / n(totals?.n_bets)) : 0,
        biggestWinCents: n(totals?.biggest_win),
        refusedBets: n(totals?.refused),
        refusedForBalance: n(totals?.refused_balance),
        rollbacks: n(totals?.rollbacks),
        newPlayers: n(fresh?.c),
        playingNow: n(now?.c),
      },
      chart: { unit, rows: chart.map((r) => ({ bucket: String(r.bucket), ...result(r) })) },
      byProvider: byProvider.map((r) => ({ id: String(r.provider), name: names.get(String(r.provider).toLowerCase()) ?? String(r.provider), ...result(r) })),
      byGame: byGame.map((r) => ({ id: String(r.game), name: gameName(String(r.game)), provider: names.get(String(r.game).split('-')[0]!.toLowerCase()) ?? String(r.game).split('-')[0], ...result(r) })),
      topPlayers: [...playerRows].sort((a, b) => b.betsCents - a.betsCents).slice(0, 10),
      biggestWinners: playerRows.filter((p) => p.profitCents < 0).sort((a, b) => a.profitCents - b.profitCents).slice(0, 10),
      biggestLosers: playerRows.filter((p) => p.profitCents > 0).sort((a, b) => b.profitCents - a.profitCents).slice(0, 10),
      biggestWins: winsTop.map((r) => ({ id: n(r.id), ...player(r), amountCents: n(r.amount_cents), game: gameName(String(r.game_id ?? '?')), at: new Date(String(r.created_at)).toISOString() })),
    };
  }
}

/** "SPB-aviator" → "Aviator", "PP-sweet_bonanza-1000" → "Sweet Bonanza 1000": a readable name from HZURA's game id. */
export function gameName(id: string): string {
  const rest = id.includes('-') ? id.slice(id.indexOf('-') + 1) : id;
  return (
    rest
      .replace(/[-_.]+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase()) || id
  );
}

type CallRow = { provider: string; txnId: string; userId: number; amountCents: number; currency: string; reason: string | null; roundId: string | null; gameId: string | null };

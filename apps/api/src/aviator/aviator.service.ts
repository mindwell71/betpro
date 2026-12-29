import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, appSettings, casinoTransactions, eq, users, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { InsufficientFunds, WalletService } from '../wallet/wallet.service';
import { FraudService } from '../fraud/fraud.service';
import { RewardsService } from '../rewards/rewards.module';
import { amountToCents } from '../casino/casino.service';

/** Our own Aviator (aviator/): its bets go in the casino ledger, so reports, My bets and VIP count them. */
export const AVIATOR_PROVIDER = 'aviator';
export const AVIATOR_GAME_ID = 'BPS-aviator';
const SIGNATURE_WINDOW_S = 300;
const VISIBLE_KEY = 'own_aviator';

const centsToAmount = (c: number) => (c / 100).toFixed(2);

export type AviatorAnswer = { status: number; body: Record<string, unknown> };
const ok = (balanceCents: number): AviatorAnswer => ({ status: 200, body: { status: 'ok', balance: centsToAmount(Math.max(0, balanceCents)) } });
const decline = (status: 402 | 403 | 409 | 400, code: string): AviatorAnswer => ({ status, body: { code } });

export interface AviatorSettings {
  enabled: boolean;
  display_name: string;
  house_edge_percent: string;
  min_bet: string;
  max_bet: string;
  max_win: string;
  max_multiplier: string;
  round_stake_limit: string;
  betting_seconds: number;
  chat_enabled: boolean;
  updated_at: string | null;
}

type Call = { txnId: string; userId: number; amountCents: number; currency: string; roundId: string | null; debitTxnId: string | null };

/**
 * The host side of our Aviator game: the game service keeps no money; it calls these
 * wallet endpoints (balance, debit, credit, rollback) and we move money in our ledger.
 * Rules (INTEGRATION.md): transaction_id is an idempotency key; credits and rollbacks are
 * never refused; a rollback returns its debit once, and may arrive before it.
 */
@Injectable()
export class AviatorService {
  private readonly logger = new Logger(AviatorService.name);
  private nameCache: { at: number; value: { enabled: boolean; name: string } } | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(FraudService) private readonly fraud: FraudService,
    @Inject(RewardsService) private readonly rewards: RewardsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** Shown on the website (admin switch). On unless the owner turned it off. */
  async visible(): Promise<boolean> {
    const [row] = await this.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, VISIBLE_KEY));
    return (row?.value as { visible?: boolean } | undefined)?.visible !== false;
  }

  async setVisible(visible: boolean, adminId: number) {
    const value = { visible };
    await this.db
      .insert(appSettings)
      .values({ key: VISIBLE_KEY, value, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.nameCache = null;
    return { visible };
  }

  get configured() {
    return Boolean(this.config.AVIATOR_GAME_URL && this.config.AVIATOR_HOST_SECRET);
  }

  /* ---------------- signatures (both directions) ---------------- */

  sign(ts: string, method: string, path: string, raw: Buffer | string): string {
    return createHmac('sha256', this.config.AVIATOR_HOST_SECRET ?? '')
      .update(`${ts}.${method.toUpperCase()}.${path}.`)
      .update(raw)
      .digest('hex');
  }

  verify(method: string, path: string, raw: Buffer | undefined, ts: unknown, sig: unknown): boolean {
    if (!this.config.AVIATOR_HOST_SECRET || typeof ts !== 'string' || typeof sig !== 'string' || !/^\d{9,11}$/.test(ts)) return false;
    if (Math.abs(Date.now() / 1000 - Number(ts)) > SIGNATURE_WINDOW_S) return false;
    const expected = this.sign(ts, method, path, raw ?? Buffer.alloc(0));
    const given = sig.trim().toLowerCase();
    return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  }

  /** A signed call to the game's host API. */
  private async host<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    if (!this.configured) throw new ServiceUnavailableException({ message: 'Aviator is not set up on this server yet', reason: 'aviator_not_configured' });
    const raw = body === undefined ? '' : JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000));
    let res: Response;
    try {
      res = await fetch(`${this.config.AVIATOR_GAME_URL!.replace(/\/$/, '')}${path}`, {
        method,
        body: raw || undefined,
        headers: { 'content-type': 'application/json', 'x-aviator-timestamp': ts, 'x-aviator-signature': this.sign(ts, method, path, raw) },
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new ServiceUnavailableException({ message: 'Aviator is not reachable right now', reason: 'aviator_unreachable' });
    }
    const data = (await res.json().catch(() => ({}))) as T & { detail?: string; fields?: Record<string, string[]> };
    if (!res.ok) {
      const fields = data.fields ? Object.values(data.fields).flat().join(' ') : '';
      throw new ServiceUnavailableException({ message: fields || data.detail || `Aviator answered ${res.status}`, reason: res.status === 400 ? 'aviator_invalid' : 'aviator_error' });
    }
    return data;
  }

  /** A one-time launch URL for a logged-in player (put in an iframe). */
  async launch(userId: number): Promise<{ url: string }> {
    if (!(await this.visible())) throw new ServiceUnavailableException({ message: 'This game is not available right now', reason: 'aviator_hidden' });
    const [u] = await this.db.select({ id: users.id, fullName: users.fullName, phone: users.phone, status: users.status }).from(users).where(eq(users.id, userId));
    if (!u || u.status !== 'active') throw new ServiceUnavailableException({ message: 'Your account cannot play right now', reason: 'player_blocked' });
    const username = (u.fullName?.trim().split(/\s+/)[0] || `Player${String(u.phone).slice(-3)}`).slice(0, 40);
    const r = await this.host<{ launch_url: string }>('POST', '/host/v1/sessions/', { player_id: String(u.id), username });
    return { url: r.launch_url };
  }

  async revoke(userId: number) {
    if (!this.configured) return;
    await this.host('POST', '/host/v1/sessions/revoke/', { player_id: String(userId) }).catch(() => undefined);
  }

  settings() {
    return this.host<AviatorSettings>('GET', '/host/v1/settings/');
  }

  async saveSettings(v: Partial<AviatorSettings>) {
    const r = await this.host<AviatorSettings>('PUT', '/host/v1/settings/', v);
    this.nameCache = null;
    return r;
  }

  stats(from: Date, to: Date) {
    return this.host<{ rounds: number; bets: number; stake: string; payout: string; ggr: string }>('GET', `/host/v1/stats/?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
  }

  status() {
    return this.host<{ enabled: boolean; running: boolean; round_id: number | null; wallet: { pending: number; stuck: number; oldest_seconds: number } }>('GET', '/host/v1/status/');
  }

  /** For the lobby: is it on, and its name (cached a minute; off when not set up). */
  async info(): Promise<{ enabled: boolean; name: string }> {
    if (!this.configured) return { enabled: false, name: 'Aviator' };
    if (this.nameCache && Date.now() - this.nameCache.at < 60_000) return this.nameCache.value;
    if (!(await this.visible())) {
      this.nameCache = { at: Date.now(), value: { enabled: false, name: 'Aviator' } };
      return this.nameCache.value;
    }
    if (this.nameCache && Date.now() - this.nameCache.at < 60_000) return this.nameCache.value;
    const value = await this.settings()
      .then((s) => ({ enabled: s.enabled, name: s.display_name }))
      .catch(() => ({ enabled: false, name: 'Aviator' }));
    this.nameCache = { at: Date.now(), value };
    return value;
  }

  /* ---------------- wallet (the game calls these) ---------------- */

  async walletCall(op: string, body: unknown): Promise<AviatorAnswer> {
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const userId = typeof b.player_id === 'string' && /^\d{1,10}$/.test(b.player_id) ? Number(b.player_id) : null;
    if (!['balance', 'debit', 'credit', 'rollback'].includes(op)) return decline(400, 'UNKNOWN_OPERATION');
    if (userId === null) return op === 'debit' ? decline(403, 'PLAYER_BLOCKED') : decline(400, 'UNKNOWN_PLAYER');
    const [u] = await this.db.select({ id: users.id, status: users.status }).from(users).where(eq(users.id, userId));
    if (!u) {
      if (op !== 'debit' && op !== 'balance') this.logger.error(`Aviator ${op} for unknown player ${userId}: ${JSON.stringify(b).slice(0, 300)}`);
      return op === 'debit' ? decline(403, 'PLAYER_BLOCKED') : decline(400, 'UNKNOWN_PLAYER');
    }
    if (op === 'balance') return ok(await this.wallet.balanceCents(userId));

    const txnId = typeof b.transaction_id === 'string' && b.transaction_id.length <= 128 ? b.transaction_id : null;
    const cents = amountToCents(b.amount);
    if (!txnId || cents === null) {
      if (op !== 'debit') this.logger.error(`Aviator ${op} without a valid transaction id or amount: ${JSON.stringify(b).slice(0, 300)}`);
      return decline(400, 'INVALID_REQUEST');
    }
    const c: Call = {
      txnId,
      userId,
      amountCents: cents,
      currency: typeof b.currency === 'string' ? b.currency.toUpperCase().slice(0, 8) : 'USD',
      roundId: b.round_id === undefined || b.round_id === null ? null : String(b.round_id).slice(0, 128),
      debitTxnId: typeof b.debit_transaction_id === 'string' ? b.debit_transaction_id.slice(0, 128) : null,
    };

    // A repeat of a call we already answered: same answer, nothing moved.
    const [seen] = await this.db.select().from(casinoTransactions).where(and(eq(casinoTransactions.provider, AVIATOR_PROVIDER), eq(casinoTransactions.txnId, txnId)));
    if (seen) {
      if (seen.status === 'refused') return seen.error === 'insufficient_balance' ? decline(402, 'INSUFFICIENT_FUNDS') : decline(403, 'PLAYER_BLOCKED');
      return ok(await this.wallet.balanceCents(userId));
    }
    if (op === 'debit') return this.debit(c, u.status);
    if (op === 'credit') return this.credit(c);
    return this.rollback(c);
  }

  private row(c: Call, operation: 'debit' | 'credit' | 'rollback', status: 'applied' | 'noop' | 'refused', extra: Partial<typeof casinoTransactions.$inferInsert> = {}) {
    return {
      provider: AVIATOR_PROVIDER,
      txnId: c.txnId,
      userId: c.userId,
      operation,
      amountCents: c.amountCents,
      currency: c.currency,
      reason: operation === 'debit' ? 'BET' : operation === 'credit' ? 'WIN' : 'REFUND',
      refTxnId: operation === 'debit' ? null : c.debitTxnId,
      roundId: c.roundId,
      gameId: AVIATOR_GAME_ID,
      status,
      ...extra,
    };
  }

  private async refuseDebit(c: Call, error: 'insufficient_balance' | 'player_blocked'): Promise<AviatorAnswer> {
    await this.db.insert(casinoTransactions).values(this.row(c, 'debit', 'refused', { error })).onConflictDoNothing();
    return error === 'insufficient_balance' ? decline(402, 'INSUFFICIENT_FUNDS') : decline(403, 'PLAYER_BLOCKED');
  }

  private async debit(c: Call, userStatus: string): Promise<AviatorAnswer> {
    // Its rollback came first: the bet must not be taken late.
    const [early] = await this.db.select({ id: casinoTransactions.id }).from(casinoTransactions).where(and(eq(casinoTransactions.provider, AVIATOR_PROVIDER), eq(casinoTransactions.refTxnId, c.txnId)));
    if (early) return decline(409, 'ALREADY_ROLLED_BACK');
    if (userStatus !== 'active' || (await this.fraud.isFrozen(c.userId))) return this.refuseDebit(c, 'player_blocked');
    try {
      const inserted = await this.db.transaction(async (tx) => {
        const [r] = await tx.insert(casinoTransactions).values(this.row(c, 'debit', c.amountCents > 0 ? 'applied' : 'noop')).onConflictDoNothing().returning({ id: casinoTransactions.id });
        if (!r) return false;
        if (c.amountCents > 0)
          await this.wallet.post(tx, {
            kind: 'casino_bet',
            reference: `casino:aviator:${c.txnId}`,
            description: 'Casino bet (Aviator)',
            legs: [
              { accountId: await this.wallet.playerAccountId(c.userId, tx), amountCents: -c.amountCents },
              { accountId: await this.wallet.systemAccountId('casino', tx), amountCents: c.amountCents },
            ],
          });
        return true;
      });
      if (inserted) void this.rewards.onRealMoneyBet(c.userId, c.amountCents);
      return ok(await this.wallet.balanceCents(c.userId));
    } catch (err) {
      if (err instanceof InsufficientFunds || (err as { response?: { reason?: string } })?.response?.reason === 'unverified_funds') return this.refuseDebit(c, 'insufficient_balance');
      throw err;
    }
  }

  /** A win (stake included). Never refused: it is money already owed. */
  private async credit(c: Call): Promise<AviatorAnswer> {
    await this.db.transaction(async (tx) => {
      const [r] = await tx.insert(casinoTransactions).values(this.row(c, 'credit', c.amountCents > 0 ? 'applied' : 'noop')).onConflictDoNothing().returning({ id: casinoTransactions.id });
      if (!r || c.amountCents <= 0) return;
      await this.wallet.post(tx, {
        kind: 'casino_win',
        reference: `casino:aviator:${c.txnId}`,
        description: 'Casino win (Aviator)',
        legs: [
          { accountId: await this.wallet.systemAccountId('casino', tx), amountCents: -c.amountCents },
          { accountId: await this.wallet.playerAccountId(c.userId, tx), amountCents: c.amountCents },
        ],
      });
    });
    return ok(await this.wallet.balanceCents(c.userId));
  }

  /** Returns what its debit took, once. A debit we never saw: nothing moves (and it is refused if it comes later). */
  private async rollback(c: Call): Promise<AviatorAnswer> {
    await this.db.transaction(async (tx) => {
      const bet = c.debitTxnId
        ? (await tx.select().from(casinoTransactions).where(and(eq(casinoTransactions.provider, AVIATOR_PROVIDER), eq(casinoTransactions.txnId, c.debitTxnId), eq(casinoTransactions.operation, 'debit'))).for('update'))[0]
        : undefined;
      const refundable = bet && bet.status === 'applied' && !bet.rolledBack && bet.userId === c.userId && bet.amountCents > 0;
      const [r] = await tx
        .insert(casinoTransactions)
        .values(this.row(c, 'rollback', refundable ? 'applied' : 'noop', { amountCents: refundable ? bet.amountCents : c.amountCents }))
        .onConflictDoNothing()
        .returning({ id: casinoTransactions.id });
      if (!r || !refundable) return;
      await tx.update(casinoTransactions).set({ rolledBack: true }).where(eq(casinoTransactions.id, bet.id));
      await this.wallet.post(tx, {
        kind: 'casino_refund',
        reference: `casino:aviator:${c.txnId}`,
        description: 'Casino bet refunded (Aviator)',
        legs: [
          { accountId: await this.wallet.systemAccountId('casino', tx), amountCents: -bet.amountCents },
          { accountId: await this.wallet.playerAccountId(c.userId, tx), amountCents: bet.amountCents },
        ],
      });
    });
    return ok(await this.wallet.balanceCents(c.userId));
  }
}

import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  and,
  appSettings,
  count,
  desc,
  eq,
  fraudAlerts,
  gt,
  gte,
  inArray,
  ledgerTransactions,
  ne,
  promotionGrants,
  sql,
  tickets,
  userSessions,
  users,
  withdrawals,
  type DbHandle,
} from '@betpro/db';
import { FRAUD_RULE_NAMES, readFraudSettings, type FraudAction, type FraudRule, type FraudSettings } from '@betpro/shared';
import { DB } from '../db/db.module';
import { NotificationsService } from '../notifications/notifications.service';

const SETTINGS_KEY = 'fraud_rules';
const CACHE_MS = 15_000;

/** Thrown when a frozen (or just-frozen) player tries to bet, withdraw or claim. */
export const frozenError = () =>
  new ForbiddenException({ message: 'Your account is under review, so betting, withdrawals and promotions are paused. Please contact support.', reason: 'account_frozen' });

/**
 * Anti-fraud checks. Each rule runs at the moment it matters (sign-up, withdrawal request, placing
 * a ticket, claiming a promotion) and, depending on the action staff chose for it, records an
 * alert (flag), freezes the account (no betting, withdrawals or claims) or suspends it (signed out,
 * no login). Staff review alerts in the admin panel and can clear them and unfreeze the player.
 */
@Injectable()
export class FraudService {
  private readonly logger = new Logger('Fraud');
  private cache: { at: number; value: FraudSettings } | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /* ---------------- settings ---------------- */

  async settings(): Promise<FraudSettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const [row] = await this.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, SETTINGS_KEY));
    const value = readFraudSettings(row?.value);
    this.cache = { at: Date.now(), value };
    return value;
  }

  async saveSettings(value: FraudSettings, adminId: number) {
    await this.db
      .insert(appSettings)
      .values({ key: SETTINGS_KEY, value, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.cache = null;
    return this.settings();
  }

  /* ---------------- frozen accounts ---------------- */

  async isFrozen(userId: number): Promise<boolean> {
    const [u] = await this.db.select({ frozenAt: users.frozenAt, status: users.status }).from(users).where(eq(users.id, userId));
    return Boolean(u?.frozenAt) || u?.status === 'suspended';
  }

  /** Stops a frozen player from betting, withdrawing or claiming. */
  async assertNotFrozen(userId: number) {
    if (await this.isFrozen(userId)) throw frozenError();
  }

  /**
   * Records what a rule found (once per reference) and applies the rule's action.
   * Returns true when the account is now frozen or suspended.
   */
  private async hit(rule: FraudRule, action: FraudAction, userIds: number[], details: string, reference: string): Promise<boolean> {
    if (action === 'off' || userIds.length === 0) return false;
    let blocked = false;
    for (const userId of [...new Set(userIds)]) {
      const [alert] = await this.db
        .insert(fraudAlerts)
        .values({ userId, rule, action, details: details.slice(0, 300), reference: `${reference}:u${userId}`.slice(0, 120) })
        .onConflictDoNothing()
        .returning({ id: fraudAlerts.id });
      if (action === 'freeze' || action === 'suspend') {
        const reason = `${FRAUD_RULE_NAMES[rule]}`.slice(0, 200);
        const frozen = await this.db
          .update(users)
          .set({ frozenAt: new Date(), frozenReason: reason })
          .where(and(eq(users.id, userId), sql`${users.frozenAt} is null`))
          .returning({ id: users.id });
        if (action === 'suspend') {
          await this.db.update(users).set({ status: 'suspended' }).where(and(eq(users.id, userId), eq(users.status, 'active')));
          await this.db.delete(userSessions).where(eq(userSessions.userId, userId));
        } else if (frozen.length) {
          await this.notifications
            .notifyUser(userId, 'account', 'Your account is under review', 'Betting, withdrawals and promotions are paused while our team checks your account. Please contact support.', '/account')
            .catch(() => undefined);
        }
        blocked = true;
      }
      if (alert) this.logger.warn(`${rule} (${action}) for player ${userId}: ${details}`);
    }
    return blocked;
  }

  /* ---------------- rules ---------------- */

  /** At sign-up: too many accounts from one network address within the window. */
  async checkSignup(userId: number, ip: string) {
    const s = await this.settings();
    if (!s.enabled || s.multiAccount.action === 'off' || !ip || ip === 'unknown') return;
    const since = new Date(Date.now() - s.multiAccount.windowHours * 3_600_000);
    const same = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.signupIp, ip), gte(users.createdAt, since)))
      .orderBy(users.id);
    if (same.length <= s.multiAccount.maxAccountsPerIp) return;
    // The accounts above the limit (the newest ones) get the action; earlier ones are flagged for review.
    const extra = same.slice(s.multiAccount.maxAccountsPerIp).map((r) => r.id);
    const details = `${same.length} accounts created from one network address in ${s.multiAccount.windowHours} h (limit ${s.multiAccount.maxAccountsPerIp})`;
    await this.hit('multiAccount', s.multiAccount.action, extra.includes(userId) ? [userId] : [], details, `multi:${ip}:${userId}`);
    await this.hit('multiAccount', 'flag', same.slice(0, s.multiAccount.maxAccountsPerIp).map((r) => r.id), details, `multi:${ip}`);
  }

  /**
   * Before a withdrawal request is accepted. Returns true when the request must be refused
   * (the player is frozen or suspended now).
   */
  async checkWithdrawal(userId: number, ecocashNumber: string, amountCents: number): Promise<boolean> {
    const s = await this.settings();
    if (!s.enabled) return false;
    let blocked = false;

    if (s.sharedWithdrawalNumber.action !== 'off') {
      const others = await this.db
        .selectDistinct({ userId: withdrawals.userId })
        .from(withdrawals)
        .where(and(eq(withdrawals.ecocashNumber, ecocashNumber), ne(withdrawals.userId, userId)));
      if (others.length) {
        const details = `EcoCash number ending ${ecocashNumber.slice(-3)} is also used by ${others.length} other account${others.length === 1 ? '' : 's'}`;
        blocked = (await this.hit('sharedWithdrawalNumber', s.sharedWithdrawalNumber.action, [userId], details, `ecocash:${ecocashNumber}`)) || blocked;
        await this.hit('sharedWithdrawalNumber', 'flag', others.map((o) => o.userId), details, `ecocash:${ecocashNumber}`);
      }
    }

    if (s.quickWithdrawal.action !== 'off') {
      // The last deposit, and what was staked (real money) since then.
      const [dep] = await this.db.execute<{ amount: string | null; at: Date | null }>(sql`
        select abs(e.amount_cents)::bigint as amount, t.created_at as at
        from ${ledgerTransactions} t
        join ledger_entries e on e.transaction_id = t.id
        join wallet_accounts a on a.id = e.account_id
        where t.kind = 'deposit' and a.user_id = ${userId} and a.kind = 'player' and e.amount_cents > 0
        order by t.created_at desc limit 1`);
      if (dep?.amount && dep.at) {
        const [st] = await this.db
          .select({ staked: sql<string>`coalesce(sum(${tickets.stakeCents}), 0)` })
          .from(tickets)
          .where(and(eq(tickets.userId, userId), gt(tickets.placedAt, new Date(dep.at)), sql`${tickets.freeBetId} is null`, sql`not ${tickets.bonusStake}`));
        // Casino bets (after refunds) and Zoom / Virtual bets count as staked too.
        const [other] = await this.db.execute<{ casino: string; zoom: string }>(sql`
          select
            (select coalesce(sum(case when operation = 'debit' then amount_cents when operation = 'rollback' then -amount_cents else 0 end), 0)
              from casino_transactions where user_id = ${userId} and status = 'applied' and created_at > ${new Date(dep.at).toISOString()}::timestamptz) as casino,
            (select coalesce(sum(stake_cents), 0) from zoom_bets where user_id = ${userId} and placed_at > ${new Date(dep.at).toISOString()}::timestamptz) as zoom`);
        const needed = Math.ceil((Number(dep.amount) * s.quickWithdrawal.minStakePercent) / 100);
        const staked = Number(st?.staked ?? 0) + Math.max(0, Number(other?.casino ?? 0)) + Number(other?.zoom ?? 0);
        if (staked < needed) {
          const details = `Withdrawal of $${(amountCents / 100).toFixed(2)} after staking $${(staked / 100).toFixed(2)} (sports, casino and Zoom) of a $${(Number(dep.amount) / 100).toFixed(2)} deposit (needs ${s.quickWithdrawal.minStakePercent}%)`;
          blocked = (await this.hit('quickWithdrawal', s.quickWithdrawal.action, [userId], details, `quickwd:${userId}:${new Date(dep.at).getTime()}`)) || blocked;
        }
      }
    }
    return blocked;
  }

  /** Before a ticket is placed. Returns true when it must be refused. */
  async checkBetVelocity(userId: number): Promise<boolean> {
    const s = await this.settings();
    if (!s.enabled || s.betVelocity.action === 'off') return false;
    const [r] = await this.db
      .select({ n: count() })
      .from(tickets)
      .where(and(eq(tickets.userId, userId), gte(tickets.placedAt, new Date(Date.now() - 60_000))));
    const n = Number(r?.n ?? 0);
    if (n < s.betVelocity.maxTicketsPerMinute) return false;
    const minute = Math.floor(Date.now() / 60_000);
    return this.hit('betVelocity', s.betVelocity.action, [userId], `${n + 1} tickets in one minute (limit ${s.betVelocity.maxTicketsPerMinute})`, `velocity:${userId}:${minute}`);
  }

  /**
   * Before a promotion is claimed: has another account on the same network already claimed it?
   * Returns true when the claim must be refused.
   */
  async checkPromoClaim(userId: number, promotionId: number, ip: string): Promise<boolean> {
    const s = await this.settings();
    if (!s.enabled || s.promoAbuse.action === 'off' || !ip || ip === 'unknown') return false;
    const others = await this.db
      .selectDistinct({ userId: promotionGrants.userId })
      .from(promotionGrants)
      .where(and(eq(promotionGrants.promotionId, promotionId), eq(promotionGrants.ip, ip), ne(promotionGrants.userId, userId)));
    if (others.length === 0) return false;
    const details = `Tried to claim promotion #${promotionId}, already claimed by ${others.length} other account${others.length === 1 ? '' : 's'} on the same network`;
    const blocked = await this.hit('promoAbuse', s.promoAbuse.action, [userId], details, `promo:${promotionId}:${ip}`);
    await this.hit('promoAbuse', 'flag', others.map((o) => o.userId), details, `promo:${promotionId}:${ip}`);
    return blocked; // "flag" only records it; freeze/suspend refuse the claim
  }

  /* ---------------- staff ---------------- */

  async list(q: { status?: 'open' | 'cleared' | 'confirmed'; page: number; pageSize: number }) {
    const where = q.status ? eq(fraudAlerts.status, q.status) : undefined;
    const [rows, [total], [open]] = await Promise.all([
      this.db
        .select({
          id: fraudAlerts.id,
          userId: fraudAlerts.userId,
          rule: fraudAlerts.rule,
          action: fraudAlerts.action,
          details: fraudAlerts.details,
          status: fraudAlerts.status,
          note: fraudAlerts.note,
          createdAt: fraudAlerts.createdAt,
          reviewedAt: fraudAlerts.reviewedAt,
          phone: users.phone,
          fullName: users.fullName,
          playerStatus: users.status,
          frozenAt: users.frozenAt,
        })
        .from(fraudAlerts)
        .innerJoin(users, eq(users.id, fraudAlerts.userId))
        .where(where)
        .orderBy(desc(fraudAlerts.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db.select({ n: count() }).from(fraudAlerts).where(where),
      this.db.select({ n: count() }).from(fraudAlerts).where(eq(fraudAlerts.status, 'open')),
    ]);
    return {
      data: rows.map((r) => ({
        ...r,
        ruleName: FRAUD_RULE_NAMES[r.rule as FraudRule] ?? r.rule,
        frozen: Boolean(r.frozenAt),
        frozenAt: undefined,
        createdAt: r.createdAt.toISOString(),
        reviewedAt: r.reviewedAt?.toISOString() ?? null,
      })),
      total: Number(total!.n),
      open: Number(open!.n),
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  /**
   * Staff decision on an alert. Clear = not fraud: the alert closes and, when the player has no
   * other open alert, the account is unfrozen. Confirm = fraud: the account is suspended.
   */
  async review(id: number, decision: 'clear' | 'confirm', note: string | undefined, adminId: number) {
    const [a] = await this.db.select().from(fraudAlerts).where(eq(fraudAlerts.id, id));
    if (!a) throw new NotFoundException('Alert not found');
    await this.db
      .update(fraudAlerts)
      .set({ status: decision === 'clear' ? 'cleared' : 'confirmed', reviewedByAdminId: adminId, reviewedAt: new Date(), note: note?.slice(0, 200) ?? null })
      .where(eq(fraudAlerts.id, id));
    if (decision === 'confirm') {
      await this.db.update(users).set({ status: 'suspended', frozenAt: sql`coalesce(${users.frozenAt}, now())`, frozenReason: 'Fraud confirmed by staff' }).where(eq(users.id, a.userId));
      await this.db.delete(userSessions).where(eq(userSessions.userId, a.userId));
    } else {
      const [left] = await this.db.select({ n: count() }).from(fraudAlerts).where(and(eq(fraudAlerts.userId, a.userId), eq(fraudAlerts.status, 'open'), inArray(fraudAlerts.action, ['freeze', 'suspend'])));
      if (Number(left!.n) === 0) await this.db.update(users).set({ frozenAt: null, frozenReason: null }).where(eq(users.id, a.userId));
    }
    return { id, userId: a.userId, decision };
  }

  /** Staff freeze or unfreeze a player by hand. */
  async setFrozen(userId: number, frozen: boolean, reason: string | undefined) {
    const [u] = await this.db
      .update(users)
      .set(frozen ? { frozenAt: new Date(), frozenReason: (reason || 'Frozen by staff').slice(0, 200) } : { frozenAt: null, frozenReason: null })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (!u) throw new NotFoundException('Player not found');
    return { id: userId, frozen };
  }
}

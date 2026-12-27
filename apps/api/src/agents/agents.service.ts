import { createHmac, randomInt } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { agents, agentSignupAdjustments, and, count, desc, eq, gt, gte, lt, referralClicks, sql, users, workers, type DbHandle } from '@betpro/db';
import { maskPhone, PeriodError, resolvePeriod, type PeriodPreset, type ResolvedPeriod } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { CommissionService } from './commission.service';

/** Deposits (Phase 8) and betting (Phase 6) are not live yet; flip these when they are. */
export const FEATURES = { deposits: true, betting: true };

/** Repeat clicks from the same visitor within this window count once. */
const CLICK_DEDUP_MINUTES = 30;

export interface Metric {
  value: number;
  /** False until the part of the platform that produces this number is live. */
  available: boolean;
}

@Injectable()
export class AgentsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CommissionService) private readonly commission: CommissionService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  period(preset: PeriodPreset, from?: string, to?: string): ResolvedPeriod {
    try {
      return resolvePeriod({ preset, from, to }, this.config.REPORTS_TIMEZONE);
    } catch (err) {
      if (err instanceof PeriodError) throw new BadRequestException({ message: err.message, reason: 'invalid_period' });
      throw err;
    }
  }

  /* ---------------- referral links ---------------- */

  async findActiveByCode(code: string) {
    const [a] = await this.db
      .select({ id: agents.id, userId: agents.userId })
      .from(agents)
      .where(and(eq(agents.code, code.toUpperCase()), eq(agents.status, 'active')))
      .limit(1);
    return a ?? null;
  }

  /** A till operator's or marketing worker's link (they have their own 9-character codes). */
  async isWorkerCode(code: string): Promise<boolean> {
    const [w] = await this.db
      .select({ id: workers.id })
      .from(workers)
      .where(and(eq(workers.code, code.toUpperCase()), eq(workers.active, true)))
      .limit(1);
    return Boolean(w);
  }

  async recordClick(code: string, ip: string): Promise<boolean> {
    const agent = await this.findActiveByCode(code);
    if (!agent) return false;
    const visitorHash = createHmac('sha256', this.config.AUTH_SECRET).update(`click:${ip}`).digest('hex');
    const [recent] = await this.db
      .select({ id: referralClicks.id })
      .from(referralClicks)
      .where(
        and(
          eq(referralClicks.agentId, agent.id),
          eq(referralClicks.visitorHash, visitorHash),
          gt(referralClicks.createdAt, new Date(Date.now() - CLICK_DEDUP_MINUTES * 60_000)),
        ),
      )
      .limit(1);
    if (!recent) await this.db.insert(referralClicks).values({ agentId: agent.id, visitorHash });
    return true;
  }

  /* ---------------- agent's own dashboard ---------------- */

  async forUser(userId: number) {
    const [a] = await this.db.select().from(agents).where(eq(agents.userId, userId)).limit(1);
    return a ?? null;
  }

  async requireAgent(userId: number) {
    const a = await this.forUser(userId);
    if (!a) throw new ForbiddenException({ message: 'This account is not an agent', reason: 'not_agent' });
    return a;
  }

  private inPeriod(column: typeof users.createdAt | typeof referralClicks.createdAt, p: ResolvedPeriod) {
    return and(p.from ? gte(column, p.from) : undefined, p.to ? lt(column, p.to) : undefined);
  }

  async stats(agentId: number, p: ResolvedPeriod) {
    const [[clicks], [signups], [customers]] = await Promise.all([
      this.db
        .select({ total: count(), unique: sql<number>`count(distinct ${referralClicks.visitorHash})::int` })
        .from(referralClicks)
        .where(and(eq(referralClicks.agentId, agentId), this.inPeriod(referralClicks.createdAt, p))),
      this.db
        .select({ verified: sql<number>`count(*) filter (where ${users.phoneVerifiedAt} is not null)::int`, total: count() })
        .from(users)
        .where(and(eq(users.referredByAgentId, agentId), this.inPeriod(users.createdAt, p))),
      this.db.select({ n: count() }).from(users).where(and(eq(users.referredByAgentId, agentId), sql`${users.phoneVerifiedAt} is not null`)),
    ]);
    // Sign-ups the owner added or took off by hand: in the period, and in total.
    const [adj] = await this.db.execute<{ period: string; total: string }>(sql`
      select coalesce(sum(delta) filter (where ${p.from ? sql`created_at >= ${p.from.toISOString()}::timestamptz` : sql`true`} and ${p.to ? sql`created_at < ${p.to.toISOString()}::timestamptz` : sql`true`}), 0) as period,
             coalesce(sum(delta), 0) as total
      from agent_signup_adjustments where agent_id = ${agentId}`);
    const adjPeriod = Number(adj?.period ?? 0);
    const adjTotal = Number(adj?.total ?? 0);
    const range = (col: string) =>
      sql.raw(
        [p.from ? `${col} >= '${p.from.toISOString()}'` : 'true', p.to ? `${col} < '${p.to.toISOString()}'` : 'true'].join(' and '),
      );
    const [inPeriod, allTime, [money]] = await Promise.all([
      this.commission.totals(agentId, p.from, p.to),
      this.commission.totals(agentId, null, null),
      this.db.execute<{ deposited: string; played: string; won: string }>(sql`
        select
          (select coalesce(sum(e.amount_cents), 0) from ledger_entries e
             join ledger_transactions t on t.id = e.transaction_id
             join wallet_accounts a on a.id = e.account_id
             join users u on u.id = a.user_id
           where u.referred_by_agent_id = ${agentId} and t.kind = 'deposit' and e.amount_cents > 0 and ${range('t.created_at')}) as deposited,
          (select count(*) from tickets k join users u on u.id = k.user_id
           where u.referred_by_agent_id = ${agentId} and ${range('k.placed_at')}) as played,
          (select count(*) from tickets k join users u on u.id = k.user_id
           where u.referred_by_agent_id = ${agentId} and k.status = 'won' and ${range('k.placed_at')}) as won`),
    ]);
    const moneyLive = FEATURES.deposits || FEATURES.betting;
    return {
      period: { preset: p.preset, fromDate: p.fromDate, toDate: p.toDate, timeZone: this.config.REPORTS_TIMEZONE },
      clicks: { value: Number(clicks!.total), available: true },
      uniqueVisitors: { value: Number(clicks!.unique), available: true },
      signups: { value: Math.max(0, Number(signups!.verified) + adjPeriod), available: true },
      unverifiedSignups: { value: Number(signups!.total) - Number(signups!.verified), available: true },
      totalCustomers: { value: Math.max(0, Number(customers!.n) + adjTotal), available: true },
      deposited: { value: Number(money!.deposited), available: FEATURES.deposits },
      commission: { value: inPeriod.total, available: moneyLive },
      commissionFirstDeposit: { value: inPeriod.firstDeposit, available: FEATURES.deposits },
      commissionTickets: { value: inPeriod.tickets, available: FEATURES.betting },
      commissionCompetitions: { value: inPeriod.competitions, available: true },
      // Payouts arrive with the wallet; until then the balance is all commission earned so far.
      balance: { value: allTime.total, available: moneyLive },
      ticketsPlayed: { value: Number(money!.played), available: FEATURES.betting },
      ticketsWon: { value: Number(money!.won), available: FEATURES.betting },
    };
  }

  async customers(agentId: number, p: ResolvedPeriod, page: number, pageSize: number) {
    const where = and(eq(users.referredByAgentId, agentId), this.inPeriod(users.createdAt, p));
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          id: users.id,
          fullName: users.fullName,
          phone: users.phone,
          countryCode: users.countryCode,
          status: users.status,
          createdAt: users.createdAt,
          verifiedAt: users.phoneVerifiedAt,
          deposited: sql<number>`(select coalesce(sum(e.amount_cents), 0)::bigint from ledger_entries e join ledger_transactions t on t.id = e.transaction_id join wallet_accounts a on a.id = e.account_id where a.user_id = "users"."id" and t.kind = 'deposit' and e.amount_cents > 0)`,
          ticketsPlayed: sql<number>`(select count(*)::int from tickets k where k.user_id = "users"."id")`,
          ticketsWon: sql<number>`(select count(*)::int from tickets k where k.user_id = "users"."id" and k.status = 'won')`,
        })
        .from(users)
        .where(where)
        .orderBy(desc(users.createdAt), desc(users.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(users).where(where),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.id,
        name: r.fullName,
        // Agents see a masked number only.
        maskedPhone: maskPhone(r.phone),
        countryCode: r.countryCode,
        verified: r.verifiedAt !== null,
        status: r.status,
        joinedAt: r.createdAt.toISOString(),
        deposited: Number(r.deposited),
        ticketsPlayed: Number(r.ticketsPlayed),
        ticketsWon: Number(r.ticketsWon),
      })),
      total: Number(total!.n),
      page,
      pageSize,
    };
  }

  async customer(agentId: number, customerId: number) {
    const [r] = await this.db
      .select({ id: users.id, fullName: users.fullName, phone: users.phone, countryCode: users.countryCode, status: users.status, createdAt: users.createdAt, verifiedAt: users.phoneVerifiedAt })
      .from(users)
      .where(and(eq(users.id, customerId), eq(users.referredByAgentId, agentId)))
      .limit(1);
    // Same answer whether the player doesn't exist or belongs to another agent.
    if (!r) throw new NotFoundException('Customer not found');
    return {
      id: r.id,
      name: r.fullName,
      maskedPhone: maskPhone(r.phone),
      countryCode: r.countryCode,
      verified: r.verifiedAt !== null,
      status: r.status,
      joinedAt: r.createdAt.toISOString(),
      ticketsAvailable: FEATURES.betting,
    };
  }

  /* ---------------- admin ---------------- */

  /** Add (or take off) sign-ups by hand. The total never goes below 0. */
  async adjustSignups(agentId: number, delta: number, reason: string, adminId: number) {
    const [a] = await this.db.select({ id: agents.id }).from(agents).where(eq(agents.id, agentId));
    if (!a) throw new NotFoundException('Agent not found');
    const current = async () => {
      const [row] = await this.db.execute<{ n: string }>(sql`
        select greatest(0, (select count(*) from users u where u.referred_by_agent_id = ${agentId} and u.phone_verified_at is not null)
          + (select coalesce(sum(delta), 0) from agent_signup_adjustments where agent_id = ${agentId})) as n`);
      return Number(row?.n ?? 0);
    };
    const before = await current();
    // Taking off more than there are would leave a negative count: take off only what is there.
    const d = Math.max(delta, -before);
    if (d === 0) throw new BadRequestException({ message: 'This agent has no sign-ups to take off', reason: 'nothing_to_take' });
    await this.db.insert(agentSignupAdjustments).values({ agentId, delta: d, reason, adminId });
    return { signups: await current(), changed: d };
  }

  async list() {
    const rows = await this.db
      .select({
        id: agents.id,
        code: agents.code,
        displayName: agents.displayName,
        status: agents.status,
        firstDepositRateBp: agents.firstDepositRateBp,
        firstDepositCapCents: agents.firstDepositCapCents,
        ticketStakeRateBp: agents.ticketStakeRateBp,
        ticketCapCents: agents.ticketCapCents,
        createdAt: agents.createdAt,
        userId: agents.userId,
        phone: users.phone,
        clicks: sql<number>`(select count(*)::int from referral_clicks rc where rc.agent_id = "agents"."id")`,
        // Real sign-ups plus any the owner added or took off by hand (never below 0).
        signups: sql<number>`greatest(0, (select count(*)::int from users u where u.referred_by_agent_id = "agents"."id" and u.phone_verified_at is not null) + (select coalesce(sum(sa.delta), 0)::int from agent_signup_adjustments sa where sa.agent_id = "agents"."id"))::int`,
        commissionCents: sql<number>`(select coalesce(sum(c.amount_cents), 0)::bigint from agent_commissions c where c.agent_id = "agents"."id" and c.status = 'earned')`,
        lockedCents: sql<number>`greatest(0, (select coalesce(sum(c.amount_cents), 0) from agent_commissions c where c.agent_id = "agents"."id" and c.status = 'earned') + (select coalesce(sum(j.amount_cents), 0) from agent_adjustments j where j.agent_id = "agents"."id") - (select coalesce(sum(p.amount_cents), 0) from agent_payouts p where p.agent_id = "agents"."id"))::bigint`,
      })
      .from(agents)
      .innerJoin(users, eq(users.id, agents.userId))
      .orderBy(desc(agents.id));
    // Strongest first: highest agent account balance, then most earned, then most sign-ups and clicks.
    return rows
      .map((r) => ({ ...r, commissionCents: Number(r.commissionCents), lockedCents: Number(r.lockedCents), createdAt: r.createdAt.toISOString() }))
      .sort((a, b) => b.lockedCents - a.lockedCents || b.commissionCents - a.commissionCents || Number(b.signups) - Number(a.signups) || Number(b.clicks ?? 0) - Number(a.clicks ?? 0) || b.id - a.id);
  }

  /**
   * Random, meaningless referral code (e.g. K7QM2XP9): no agent name, nothing betting-related.
   * Ambiguous characters (0/O, 1/I/L) are left out so codes are easy to read aloud.
   */
  private async uniqueCode(): Promise<string> {
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    for (let i = 0; i < 20; i++) {
      const code = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
      const [taken] = await this.db.select({ id: agents.id }).from(agents).where(eq(agents.code, code)).limit(1);
      if (!taken) return code;
    }
    throw new ConflictException('Could not generate a unique code, please try again');
  }

  /** Gives an agent a fresh random link; the old link stops working. */
  async newCode(id: number) {
    const code = await this.uniqueCode();
    const [row] = await this.db.update(agents).set({ code }).where(eq(agents.id, id)).returning();
    if (!row) throw new NotFoundException('Agent not found');
    return row;
  }

  /** New agents get the standard commission plan (database defaults). */
  async create(input: { phone: string; displayName: string } | { userId: number; displayName: string }) {
    const [user] = await this.db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where('userId' in input ? eq(users.id, input.userId) : eq(users.phone, input.phone))
      .limit(1);
    if (!user) throw new NotFoundException({ message: 'No player has registered with this phone number yet', reason: 'no_player' });
    if (user.status !== 'active') throw new BadRequestException({ message: 'The player must have a verified, active account', reason: 'player_not_active' });
    if (await this.forUser(user.id)) throw new ConflictException({ message: 'This player is already an agent', reason: 'already_agent' });
    const code = await this.uniqueCode();
    const [row] = await this.db
      .insert(agents)
      .values({ userId: user.id, code, displayName: input.displayName })
      .returning();
    return row!;
  }

  async update(id: number, patch: Partial<{ status: 'active' | 'suspended'; displayName: string; firstDepositRateBp: number; firstDepositCapCents: number; ticketStakeRateBp: number; ticketCapCents: number }>) {
    const [row] = await this.db.update(agents).set(patch).where(eq(agents.id, id)).returning();
    if (!row) throw new NotFoundException('Agent not found');
    return row;
  }
}

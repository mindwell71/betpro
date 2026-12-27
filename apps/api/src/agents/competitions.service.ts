import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { agentCommissions, agentCompetitions, agents, and, desc, eq, sql, type DbHandle } from '@betpro/db';
import { competitionTiersSchema, reachedTiers, type CompetitionMetric, type CompetitionTier } from '@betpro/shared';
import { DB } from '../db/db.module';

/**
 * Agent competitions: within a date range, agents are measured on one metric; reaching a target
 * level adds that level's bonus to the agent's commission (once per level, enforced by the
 * unique (kind, source_ref) index on agent_commissions).
 */
@Injectable()
export class CompetitionsService {
  private readonly logger = new Logger('Competitions');

  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  private get db() {
    return this.handle.db;
  }

  parseTiers(tiers: unknown): CompetitionTier[] {
    const r = competitionTiersSchema.safeParse(tiers);
    if (!r.success) throw new BadRequestException({ message: r.error.issues[0]?.message ?? 'Invalid target levels', reason: 'invalid_tiers' });
    return r.data;
  }

  async create(
    input: { name: string; description?: string; metric: CompetitionMetric; startsAt: Date; endsAt: Date; tiers: unknown; minDepositCents?: number; targetToBeat?: number | null; targetRequired?: boolean },
    adminId: number,
  ) {
    if (input.endsAt <= input.startsAt) throw new BadRequestException({ message: 'The end must be after the start', reason: 'invalid_dates' });
    const minDepositCents = input.metric === 'depositing_signups' ? (input.minDepositCents ?? 0) : 0;
    if (input.metric === 'depositing_signups' && minDepositCents < 1) throw new BadRequestException({ message: 'Set the minimum deposit', reason: 'invalid_min_deposit' });
    const [row] = await this.db
      .insert(agentCompetitions)
      .values({
        name: input.name,
        description: input.description ?? null,
        metric: input.metric,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        tiers: this.parseTiers(input.tiers),
        minDepositCents,
        targetToBeat: input.targetToBeat ?? null,
        targetRequired: Boolean(input.targetToBeat) && Boolean(input.targetRequired),
        createdByAdminId: adminId,
      })
      .returning();
    return row!;
  }

  /**
   * Creates the ready-made set of hard competitions, starting now. One that is already running
   * (same name, not ended) is skipped, so pressing the button twice makes no copies.
   */
  async createPresets(adminId: number, now = new Date()) {
    const days = (n: number) => new Date(now.getTime() + n * 86_400_000);
    const usd = (n: number) => n * 100;
    const presets: { name: string; description: string; metric: CompetitionMetric; endsAt: Date; tiers: CompetitionTier[]; minDepositCents?: number }[] = [
      { name: 'Monthly Sign-up Champion', description: 'Bring new players who deposit at least $10 each this month.', metric: 'depositing_signups', minDepositCents: usd(10), endsAt: days(30),
        tiers: [{ target: 150, rewardCents: usd(40) }, { target: 300, rewardCents: usd(100) }, { target: 600, rewardCents: usd(250) }] },
      { name: 'First Deposit Rush', description: 'First deposits by your customers in two weeks.', metric: 'first_deposits', endsAt: days(14),
        tiers: [{ target: 120, rewardCents: usd(25) }, { target: 250, rewardCents: usd(60) }, { target: 500, rewardCents: usd(150) }] },
      { name: 'Big Depositors Club', description: 'Total deposits by your customers this month.', metric: 'deposit_volume', endsAt: days(30),
        tiers: [{ target: usd(15_000), rewardCents: usd(75) }, { target: usd(40_000), rewardCents: usd(200) }, { target: usd(100_000), rewardCents: usd(500) }] },
      { name: 'Turnover King', description: 'Total stakes by your customers this month.', metric: 'stake_volume', endsAt: days(30),
        tiers: [{ target: usd(50_000), rewardCents: usd(100) }, { target: usd(150_000), rewardCents: usd(300) }, { target: usd(400_000), rewardCents: usd(800) }] },
      { name: 'Weekly Sprint', description: 'New players who deposit at least $20 each this week.', metric: 'depositing_signups', minDepositCents: usd(20), endsAt: days(7),
        tiers: [{ target: 60, rewardCents: usd(15) }, { target: 120, rewardCents: usd(40) }, { target: 250, rewardCents: usd(100) }] },
      { name: 'Quarter Legend', description: 'Total stakes by your customers over three months.', metric: 'stake_volume', endsAt: days(90),
        tiers: [{ target: usd(250_000), rewardCents: usd(300) }, { target: usd(750_000), rewardCents: usd(1_000) }, { target: usd(2_000_000), rewardCents: usd(3_000) }] },
    ];
    const running = await this.db
      .select({ name: agentCompetitions.name })
      .from(agentCompetitions)
      .where(sql`${agentCompetitions.endsAt} > ${now.toISOString()}`);
    const taken = new Set(running.map((r) => r.name));
    const created: string[] = [];
    for (const p of presets) {
      if (taken.has(p.name)) continue;
      await this.create({ ...p, startsAt: now }, adminId);
      created.push(p.name);
    }
    return { created, skipped: presets.length - created.length };
  }

  /** Delete a competition. Bonuses already paid to agents stay paid. */
  async remove(id: number) {
    const [row] = await this.db.delete(agentCompetitions).where(eq(agentCompetitions.id, id)).returning({ id: agentCompetitions.id, name: agentCompetitions.name });
    if (!row) throw new NotFoundException('Competition not found');
    return row;
  }

  /** The "Target to beat" on the leaderboard, and whether prizes need it reached. */
  async setTarget(id: number, targetToBeat: number | null | undefined, targetRequired: boolean | undefined) {
    const [cur] = await this.db.select().from(agentCompetitions).where(eq(agentCompetitions.id, id));
    if (!cur) throw new NotFoundException('Competition not found');
    const target = targetToBeat === undefined ? cur.targetToBeat : targetToBeat;
    const [row] = await this.db
      .update(agentCompetitions)
      .set({ targetToBeat: target, targetRequired: Boolean(target) && (targetRequired ?? cur.targetRequired), updatedAt: new Date() })
      .where(eq(agentCompetitions.id, id))
      .returning();
    return row!;
  }

  async setActive(id: number, active: boolean) {
    const [row] = await this.db.update(agentCompetitions).set({ active }).where(eq(agentCompetitions.id, id)).returning();
    if (!row) throw new NotFoundException('Competition not found');
    return row;
  }

  async list() {
    const rows = await this.db
      .select({
        id: agentCompetitions.id,
        name: agentCompetitions.name,
        description: agentCompetitions.description,
        metric: agentCompetitions.metric,
        startsAt: agentCompetitions.startsAt,
        endsAt: agentCompetitions.endsAt,
        active: agentCompetitions.active,
        tiers: agentCompetitions.tiers,
        minDepositCents: agentCompetitions.minDepositCents,
        bonusesPaid: sql<number>`(select count(*)::int from agent_commissions c where c.kind = 'competition_bonus' and c.source_ref like 'competition:' || "agent_competitions"."id" || ':%')`,
        bonusCents: sql<number>`(select coalesce(sum(c.amount_cents), 0)::bigint from agent_commissions c where c.kind = 'competition_bonus' and c.status = 'earned' and c.source_ref like 'competition:' || "agent_competitions"."id" || ':%')`,
      })
      .from(agentCompetitions)
      .orderBy(desc(agentCompetitions.startsAt));
    return rows.map((r) => ({ ...r, bonusCents: Number(r.bonusCents), startsAt: r.startsAt.toISOString(), endsAt: r.endsAt.toISOString() }));
  }

  /** Progress of every active agent in a competition, best first. */
  async progress(competitionId: number): Promise<{ agentId: number; displayName: string; progress: number }[]> {
    const [c] = await this.db.select().from(agentCompetitions).where(eq(agentCompetitions.id, competitionId));
    if (!c) throw new NotFoundException('Competition not found');
    const from = c.startsAt.toISOString();
    const to = new Date(Math.min(c.endsAt.getTime(), Date.now())).toISOString();
    // Sign-ups the owner added or took off by hand during the competition.
    const adjIn = sql`coalesce((select sum(sa.delta) from agent_signup_adjustments sa where sa.agent_id = a.id and sa.created_at >= ${from} and sa.created_at < ${to}), 0)`;
    const metricSql = {
      // Customers referred by the agent who verified their phone during the competition.
      signups: sql`greatest(0, (select count(*) from users u where u.referred_by_agent_id = a.id and u.phone_verified_at >= ${from} and u.phone_verified_at < ${to}) + ${adjIn})`,
      // Referred customers whose very first deposit fell inside the competition.
      first_deposits: sql`(select count(*) from users u where u.referred_by_agent_id = a.id and (
          select min(t.created_at) from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
          join wallet_accounts w on w.id = e.account_id where w.user_id = u.id and t.kind = 'deposit' and e.amount_cents > 0
        ) >= ${from} and (
          select min(t.created_at) from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
          join wallet_accounts w on w.id = e.account_id where w.user_id = u.id and t.kind = 'deposit' and e.amount_cents > 0
        ) < ${to})`,
      deposit_volume: sql`(select coalesce(sum(e.amount_cents), 0) from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
          join wallet_accounts w on w.id = e.account_id join users u on u.id = w.user_id
          where u.referred_by_agent_id = a.id and t.kind = 'deposit' and e.amount_cents > 0 and t.created_at >= ${from} and t.created_at < ${to})`,
      // Real-money stakes only (no free bets or bonus tickets), excluding voided tickets.
      stake_volume: sql`(select coalesce(sum(k.stake_cents), 0) from tickets k join users u on u.id = k.user_id
          where u.referred_by_agent_id = a.id and k.free_bet_id is null and not k.bonus_stake and k.status <> 'void' and k.placed_at >= ${from} and k.placed_at < ${to})`,
      // Customers who signed up (verified their phone) during the competition and deposited at least
      // the minimum in total during it.
      depositing_signups: sql`greatest(0, ${adjIn} + (select count(*) from users u where u.referred_by_agent_id = a.id and u.phone_verified_at >= ${from} and u.phone_verified_at < ${to}
          and (select coalesce(sum(e.amount_cents), 0) from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
               join wallet_accounts w on w.id = e.account_id
               where w.user_id = u.id and w.kind = 'player' and t.kind = 'deposit' and e.amount_cents > 0 and t.created_at >= ${from} and t.created_at < ${to}) >= ${c.minDepositCents}))`,
    }[c.metric];
    const rows = await this.db.execute<{ id: number; display_name: string; progress: string }>(
      sql`select a.id, a.display_name, ${metricSql} as progress from agents a where a.status = 'active' order by progress desc, a.id`,
    );
    return rows.map((r) => ({ agentId: Number(r.id), displayName: r.display_name, progress: Number(r.progress) }));
  }

  /** Pays every level reached in running competitions (and finishes ones that just ended). */
  async evaluateAll(now: Date = new Date()) {
    const comps = await this.db
      .select()
      .from(agentCompetitions)
      .where(and(eq(agentCompetitions.active, true), sql`${agentCompetitions.startsAt} <= ${now.toISOString()}`, sql`${agentCompetitions.endsAt} > ${new Date(now.getTime() - 86_400_000).toISOString()}`));
    let paid = 0;
    for (const c of comps) {
      const tiers = c.tiers as CompetitionTier[];
      for (const p of await this.progress(c.id)) {
        // When the owner requires it, prizes are only for agents who reached the target to beat.
        if (c.targetRequired && c.targetToBeat && p.progress < c.targetToBeat) continue;
        for (const t of reachedTiers(tiers, p.progress)) {
          const rows = await this.db
            .insert(agentCommissions)
            .values({
              agentId: p.agentId,
              customerId: null,
              kind: 'competition_bonus',
              sourceRef: `competition:${c.id}:agent:${p.agentId}:level:${t.level}`,
              baseAmountCents: p.progress,
              rateBp: 0,
              capCents: 0,
              amountCents: t.rewardCents,
            })
            .onConflictDoNothing()
            .returning({ id: agentCommissions.id });
          if (rows.length) {
            paid++;
            this.logger.log(`Agent ${p.agentId} reached level ${t.level} in competition ${c.id}: +${t.rewardCents}c`);
          }
        }
      }
    }
    return { competitions: comps.length, bonusesPaid: paid };
  }

  /** Competitions shown to an agent: running and recently ended, with their own standing. */
  async forAgent(agentId: number) {
    const comps = await this.db
      .select()
      .from(agentCompetitions)
      .where(and(eq(agentCompetitions.active, true), sql`${agentCompetitions.endsAt} > now() - interval '14 days'`))
      .orderBy(agentCompetitions.endsAt);
    const out = [];
    for (const c of comps) {
      const tiers = c.tiers as CompetitionTier[];
      const board = c.startsAt <= new Date() ? await this.progress(c.id) : [];
      const meIdx = board.findIndex((b) => b.agentId === agentId);
      const mine = meIdx >= 0 ? board[meIdx]!.progress : 0;
      const earned = await this.db
        .select({ amount: agentCommissions.amountCents, ref: agentCommissions.sourceRef })
        .from(agentCommissions)
        .where(and(eq(agentCommissions.agentId, agentId), eq(agentCommissions.kind, 'competition_bonus'), sql`${agentCommissions.sourceRef} like ${`competition:${c.id}:%`}`));
      out.push({
        id: c.id,
        name: c.name,
        description: c.description,
        metric: c.metric,
        minDepositCents: c.minDepositCents,
        startsAt: c.startsAt.toISOString(),
        endsAt: c.endsAt.toISOString(),
        status: c.startsAt > new Date() ? 'upcoming' : c.endsAt <= new Date() ? 'ended' : 'running',
        tiers: tiers.map((t, i) => ({ ...t, level: i + 1, reached: mine >= t.target })),
        myProgress: mine,
        myRank: meIdx >= 0 ? meIdx + 1 : null,
        agents: board.length,
        earnedCents: earned.reduce((a, e) => a + Number(e.amount), 0),
        // Other agents stay anonymous: only positions and their numbers are shown.
        leaderboard: board.slice(0, 10).map((b, i) => ({ rank: i + 1, progress: b.progress, isMe: b.agentId === agentId })),
        // The owner's "Target to beat" (not an agent): shown as its own marked row, without a rank.
        target: c.targetToBeat ? { value: c.targetToBeat, required: c.targetRequired, reached: mine >= c.targetToBeat, toGo: Math.max(0, c.targetToBeat - mine) } : null,
      });
    }
    return out;
  }

  async leaderboard(competitionId: number) {
    const [c] = await this.db.select().from(agentCompetitions).where(eq(agentCompetitions.id, competitionId));
    if (!c) throw new NotFoundException('Competition not found');
    const board = await this.progress(competitionId);
    const earned = await this.db
      .select({ agentId: agentCommissions.agentId, amount: sql<number>`sum(${agentCommissions.amountCents})::bigint`, levels: sql<number>`count(*)::int` })
      .from(agentCommissions)
      .where(and(eq(agentCommissions.kind, 'competition_bonus'), sql`${agentCommissions.sourceRef} like ${`competition:${competitionId}:%`}`))
      .groupBy(agentCommissions.agentId);
    const byAgent = new Map(earned.map((e) => [e.agentId, e]));
    const agentRows = await this.db.select({ id: agents.id, code: agents.code }).from(agents);
    const codes = new Map(agentRows.map((a) => [a.id, a.code]));
    return {
      competition: { ...c, startsAt: c.startsAt.toISOString(), endsAt: c.endsAt.toISOString() },
      data: board.map((b, i) => ({
        rank: i + 1,
        ...b,
        code: codes.get(b.agentId),
        levelsReached: byAgent.get(b.agentId)?.levels ?? 0,
        bonusCents: Number(byAgent.get(b.agentId)?.amount ?? 0),
      })),
    };
  }
}

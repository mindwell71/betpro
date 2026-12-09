import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { agentApplications, agentPayouts, agents, desc, eq, sql, users, type DbHandle } from '@betpro/db';
import { agentReleaseTimes, formatUsd } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { AgentsModule } from '../agents/agents.module';
import { AgentsService } from '../agents/agents.service';
import { WalletModule } from '../wallet/wallet.module';
import { WalletService } from '../wallet/wallet.service';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * Becoming an agent (approved automatically the moment a player asks) and the locked agent account:
 * commission goes into it automatically after each first deposit and ticket, stays locked, and is
 * released into the agent's main wallet automatically every Wednesday at 12:00 (reports time zone).
 * Commission of a ticket voided later is taken off the next release.
 */
@Injectable()
export class AgentAccountService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /* ---------------- requests to become an agent ---------------- */

  private view(a: typeof agentApplications.$inferSelect) {
    return { id: a.id, displayName: a.displayName, message: a.message, status: a.status, rejectReason: a.rejectReason, createdAt: a.createdAt.toISOString(), decidedAt: a.decidedAt?.toISOString() ?? null };
  }

  /** The player's latest request (or null). */
  async myApplication(userId: number) {
    const [a] = await this.db.select().from(agentApplications).where(eq(agentApplications.userId, userId)).orderBy(desc(agentApplications.id)).limit(1);
    return a ? this.view(a) : null;
  }

  async apply(userId: number, input: { displayName: string; message?: string }) {
    const [u] = await this.db.select({ status: users.status, verified: users.phoneVerifiedAt }).from(users).where(eq(users.id, userId));
    if (u?.status !== 'active') throw new BadRequestException({ message: 'Your account must be active to become an agent', reason: 'not_active' });
    if (await this.agents.forUser(userId)) throw new ConflictException({ message: 'You are already an agent', reason: 'already_agent' });
    const [row] = await this.db
      .insert(agentApplications)
      .values({ userId, displayName: input.displayName, message: input.message || null })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new ConflictException({ message: 'Your request is already waiting for an answer', reason: 'already_pending' });
    // Approved straight away: the player is an agent as soon as the request is saved.
    await this.approve(row.id, null);
    const [done] = await this.db.select().from(agentApplications).where(eq(agentApplications.id, row.id));
    return this.view(done!);
  }

  async listApplications(status: 'pending' | 'approved' | 'rejected' | 'all') {
    const rows = await this.db
      .select({ a: agentApplications, phone: users.phone, fullName: users.fullName, joinedAt: users.createdAt })
      .from(agentApplications)
      .innerJoin(users, eq(users.id, agentApplications.userId))
      .where(status === 'all' ? undefined : eq(agentApplications.status, status))
      .orderBy(desc(agentApplications.id))
      .limit(200);
    return rows.map((r) => ({ ...this.view(r.a), userId: r.a.userId, phone: r.phone, fullName: r.fullName, joinedAt: r.joinedAt.toISOString() }));
  }

  private async pendingOrThrow(id: number) {
    const [a] = await this.db.select().from(agentApplications).where(eq(agentApplications.id, id));
    if (!a) throw new NotFoundException({ message: 'Request not found', reason: 'not_found' });
    if (a.status !== 'pending') throw new ConflictException({ message: `This request was already ${a.status}`, reason: 'already_decided' });
    return a;
  }

  /** Approve: the player becomes an agent with the standard commission plan. */
  async approve(id: number, adminId: number | null) {
    const a = await this.pendingOrThrow(id);
    const agent = await this.agents.create({ userId: a.userId, displayName: a.displayName });
    await this.db.update(agentApplications).set({ status: 'approved', decidedByAdminId: adminId, decidedAt: new Date() }).where(eq(agentApplications.id, id));
    await this.notifications.notifyUser(a.userId, 'agent', 'You are now a BetProStar agent', 'Your request was approved. Open your Agent dashboard to get your referral link. Your commission goes into your locked agent account and is released to your wallet every Wednesday at 12:00.', '/agent');
    return { agentId: agent.id, code: agent.code };
  }

  async reject(id: number, reason: string, adminId: number) {
    const a = await this.pendingOrThrow(id);
    await this.db.update(agentApplications).set({ status: 'rejected', rejectReason: reason, decidedByAdminId: adminId, decidedAt: new Date() }).where(eq(agentApplications.id, id));
    await this.notifications.notifyUser(a.userId, 'agent', 'Your agent request was not approved', reason.slice(0, 300), '/agent/apply');
    return { ok: true };
  }

  /* ---------------- locked agent account, released Wednesday 12:00 ---------------- */

  /** Commission earned before `before` (null = all) and what was released so far. */
  private async sums(tx: { execute: DbHandle['db']['execute'] }, agentId: number, before: Date) {
    const [row] = await tx.execute<{ released: string; locked: string; paid: string; n: string }>(sql`
      select
        coalesce((select sum(amount_cents) from agent_commissions where agent_id = ${agentId} and status = 'earned' and created_at < ${before.toISOString()}), 0) as released,
        coalesce((select sum(amount_cents) from agent_commissions where agent_id = ${agentId} and status = 'earned' and created_at >= ${before.toISOString()}), 0) as locked,
        coalesce((select sum(amount_cents) from agent_payouts where agent_id = ${agentId}), 0) as paid,
        (select count(*) from agent_payouts where agent_id = ${agentId}) as n`);
    return { released: Number(row!.released), locked: Number(row!.locked), paid: Number(row!.paid), n: Number(row!.n) };
  }

  async account(agentId: number, now = new Date()) {
    const { last, next } = agentReleaseTimes(this.config.REPORTS_TIMEZONE, now);
    const o = await this.sums(this.db, agentId, last);
    const payouts = await this.db.select().from(agentPayouts).where(eq(agentPayouts.agentId, agentId)).orderBy(desc(agentPayouts.id)).limit(10);
    // Released but not yet paid (e.g. the agent was suspended at release time) stays locked too.
    const unpaid = Math.max(0, o.released - o.paid);
    return {
      lockedCents: o.locked + unpaid,
      releasedCents: o.paid,
      // Commission of voided tickets that will be taken off the next release.
      toDeductCents: Math.max(0, o.paid - o.released),
      nextReleaseAt: next.toISOString(),
      payouts: payouts.map((p) => ({ id: p.id, amountCents: p.amountCents, createdAt: p.createdAt.toISOString() })),
    };
  }

  /** Releases the agent's commission from before the last Wednesday 12:00 into their wallet. */
  async release(agentId: number, now = new Date()): Promise<number> {
    const [agent] = await this.db.select({ id: agents.id, userId: agents.userId, status: agents.status }).from(agents).where(eq(agents.id, agentId));
    if (!agent || agent.status !== 'active') return 0;
    const { last } = agentReleaseTimes(this.config.REPORTS_TIMEZONE, now);
    const amount = await this.db.transaction(async (tx) => {
      // One release at a time per agent, so the same commission is never paid twice.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`agent-payout:${agent.id}`}))`);
      const o = await this.sums(tx, agent.id, last);
      const due = o.released - o.paid;
      if (due <= 0) return 0;
      const reference = `agent-payout:${agent.id}:${o.n + 1}`;
      await this.wallet.post(tx, {
        kind: 'agent_payout',
        reference,
        description: 'Agent commission released (Wednesday 12:00)',
        legs: [
          { accountId: await this.wallet.systemAccountId('house', tx), amountCents: -due },
          { accountId: await this.wallet.playerAccountId(agent.userId, tx), amountCents: due },
        ],
      });
      await tx.insert(agentPayouts).values({ agentId: agent.id, amountCents: due, reference });
      return due;
    });
    if (amount > 0) await this.notifications.notifyUser(agent.userId, 'agent', 'Your agent commission was released', `${formatUsd(amount)} is now in your main balance. You can bet with it or withdraw it.`, '/wallet');
    return amount;
  }

  /**
   * Worker job (every minute): after each Wednesday 12:00, releases every active agent's locked
   * commission into their wallet. Safe to run again: nothing is paid twice.
   */
  async releaseDue(now = new Date()) {
    const { last } = agentReleaseTimes(this.config.REPORTS_TIMEZONE, now);
    const due = await this.db.execute<{ id: number }>(sql`
      select a.id from agents a
      where a.status = 'active'
        and coalesce((select sum(amount_cents) from agent_commissions c where c.agent_id = a.id and c.status = 'earned' and c.created_at < ${last.toISOString()}), 0)
          > coalesce((select sum(amount_cents) from agent_payouts p where p.agent_id = a.id), 0)`);
    let agentsPaid = 0;
    let cents = 0;
    for (const d of due) {
      const paid = await this.release(Number(d.id), now).catch(() => 0);
      if (paid > 0) {
        agentsPaid++;
        cents += paid;
      }
    }
    return { agents: agentsPaid, cents };
  }
}

const applySchema = z.object({ displayName: z.string().trim().min(2).max(80), message: z.string().trim().max(500).optional() });

@Controller({ path: 'agent', version: '1' })
@UseGuards(PlayerGuard)
export class PlayerAgentAccountController {
  constructor(
    @Inject(AgentAccountService) private readonly svc: AgentAccountService,
    @Inject(AgentsService) private readonly agents: AgentsService,
  ) {}

  @Get('application')
  async application(@CurrentPlayer() p: PlayerIdentity) {
    return { application: await this.svc.myApplication(p.id), isAgent: Boolean(await this.agents.forUser(p.id)) };
  }

  @Post('apply')
  async apply(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown) {
    return this.svc.apply(p.id, parse(applySchema, body));
  }

  @Get('account')
  async account(@CurrentPlayer() p: PlayerIdentity) {
    const a = await this.agents.requireAgent(p.id);
    return this.svc.account(a.id);
  }
}

@Controller('admin/agent-applications')
@UseGuards(AdminGuard)
export class AdminAgentApplicationsController {
  constructor(
    @Inject(AgentAccountService) private readonly svc: AgentAccountService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@Query() q: Record<string, unknown>) {
    const { status } = parse(z.object({ status: z.enum(['pending', 'approved', 'rejected', 'all']).default('pending') }), q);
    return { data: await this.svc.listApplications(status) };
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async approve(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.svc.approve(id, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'agent_application.approve', entity: 'agent_application', entityId: id, details: r, ip });
    return r;
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async reject(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { reason } = parse(z.object({ reason: z.string().trim().min(2).max(300) }), body);
    const r = await this.svc.reject(id, reason, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'agent_application.reject', entity: 'agent_application', entityId: id, details: { reason }, ip });
    return r;
  }
}

@Module({
  imports: [AuthModule, AdminModule, AgentsModule, WalletModule],
  controllers: [PlayerAgentAccountController, AdminAgentApplicationsController],
  providers: [AgentAccountService],
  exports: [AgentAccountService],
})
export class AgentAccountModule {}

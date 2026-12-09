import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { agentApplications, agentCommissions, agentPayouts, agents, and, desc, eq, sql, users, type DbHandle } from '@betpro/db';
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
 * Becoming an agent (players ask, staff approve or reject) and the agent account: commission is
 * locked in the agent account and released every Wednesday at 12:00 (reports time zone). Released
 * commission can be moved to the agent's main wallet, from where it is withdrawn like any money.
 */
@Injectable()
export class AgentAccountService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(WalletService) private readonly wallet: WalletService,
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
    return this.view(row);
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
  async approve(id: number, adminId: number) {
    const a = await this.pendingOrThrow(id);
    const agent = await this.agents.create({ userId: a.userId, displayName: a.displayName });
    await this.db.update(agentApplications).set({ status: 'approved', decidedByAdminId: adminId, decidedAt: new Date() }).where(eq(agentApplications.id, id));
    await this.notifications.notifyUser(a.userId, 'agent', 'You are now a BetProStar agent', 'Your request was approved. Open your Agent dashboard to get your referral link.', '/agent');
    return { agentId: agent.id, code: agent.code };
  }

  async reject(id: number, reason: string, adminId: number) {
    const a = await this.pendingOrThrow(id);
    await this.db.update(agentApplications).set({ status: 'rejected', rejectReason: reason, decidedByAdminId: adminId, decidedAt: new Date() }).where(eq(agentApplications.id, id));
    await this.notifications.notifyUser(a.userId, 'agent', 'Your agent request was not approved', reason.slice(0, 300), '/agent/apply');
    return { ok: true };
  }

  /* ---------------- agent account (locked until Wednesday 12:00) ---------------- */

  async account(agentId: number, now = new Date()) {
    const { last, next } = agentReleaseTimes(this.config.REPORTS_TIMEZONE, now);
    const [row] = await this.db.execute<{ released: string; locked: string; paid: string }>(sql`
      select
        coalesce((select sum(amount_cents) from agent_commissions where agent_id = ${agentId} and status = 'earned' and created_at < ${last.toISOString()}), 0) as released,
        coalesce((select sum(amount_cents) from agent_commissions where agent_id = ${agentId} and status = 'earned' and created_at >= ${last.toISOString()}), 0) as locked,
        coalesce((select sum(amount_cents) from agent_payouts where agent_id = ${agentId}), 0) as paid`);
    const released = Number(row?.released ?? 0);
    const paid = Number(row?.paid ?? 0);
    const payouts = await this.db.select().from(agentPayouts).where(eq(agentPayouts.agentId, agentId)).orderBy(desc(agentPayouts.id)).limit(10);
    return {
      // Commission reversed after it was withdrawn can make this dip below zero: it is never shown as negative.
      availableCents: Math.max(0, released - paid),
      lockedCents: Number(row?.locked ?? 0),
      withdrawnCents: paid,
      lastReleaseAt: last.toISOString(),
      nextReleaseAt: next.toISOString(),
      payouts: payouts.map((p) => ({ id: p.id, amountCents: p.amountCents, createdAt: p.createdAt.toISOString() })),
    };
  }

  /** Moves all released commission to the agent's main wallet. */
  async withdraw(userId: number) {
    const agent = await this.agents.requireAgent(userId);
    if (agent.status !== 'active') throw new ForbiddenException({ message: 'Your agent account is suspended. Please contact support.', reason: 'agent_suspended' });
    const result = await this.db.transaction(async (tx) => {
      // One withdrawal at a time per agent, so the same money is never moved twice.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`agent-payout:${agent.id}`}))`);
      const { last, next } = agentReleaseTimes(this.config.REPORTS_TIMEZONE);
      const [row] = await tx.execute<{ released: string; paid: string; n: string }>(sql`
        select
          coalesce((select sum(amount_cents) from agent_commissions where agent_id = ${agent.id} and status = 'earned' and created_at < ${last.toISOString()}), 0) as released,
          coalesce((select sum(amount_cents) from agent_payouts where agent_id = ${agent.id}), 0) as paid,
          (select count(*) from agent_payouts where agent_id = ${agent.id}) as n`);
      const amount = Number(row!.released) - Number(row!.paid);
      if (amount <= 0) {
        const when = next.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: this.config.REPORTS_TIMEZONE });
        throw new ConflictException({ message: `Nothing to withdraw yet. Your commission is locked until ${when}.`, reason: 'locked', nextReleaseAt: next.toISOString() });
      }
      const reference = `agent-payout:${agent.id}:${Number(row!.n) + 1}`;
      await this.wallet.post(tx, {
        kind: 'agent_payout',
        reference,
        description: 'Agent commission moved to your wallet',
        legs: [
          { accountId: await this.wallet.systemAccountId('house', tx), amountCents: -amount },
          { accountId: await this.wallet.playerAccountId(userId, tx), amountCents: amount },
        ],
      });
      await tx.insert(agentPayouts).values({ agentId: agent.id, amountCents: amount, reference });
      return amount;
    });
    await this.notifications.notifyUser(userId, 'agent', 'Commission moved to your wallet', `${formatUsd(result)} is now in your main balance. You can bet with it or withdraw it.`, '/wallet');
    return { amountCents: result, balanceCents: await this.wallet.balanceCents(userId) };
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

  @Post('account/withdraw')
  @HttpCode(200)
  withdraw(@CurrentPlayer() p: PlayerIdentity) {
    return this.svc.withdraw(p.id);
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

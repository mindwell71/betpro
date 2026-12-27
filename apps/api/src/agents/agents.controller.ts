import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { agentLevelsProblem, COMPETITION_METRICS, normalizePhone, PERIOD_PRESETS } from '@betpro/shared';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { AgentsService } from './agents.service';
import { AgentLevelsService } from './agent-levels.service';
import { CompetitionsService } from './competitions.service';

export const referralCode = z.string().trim().regex(/^[A-Za-z0-9]{3,20}$/, 'Codes use 3–20 letters and numbers');

const periodQuery = z.object({
  period: z.enum(PERIOD_PRESETS).default('today'),
  from: z.string().optional(),
  to: z.string().optional(),
});
const pageQuery = periodQuery.extend({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

@Controller({ path: 'referrals', version: '1' })
export class ReferralsController {
  constructor(@Inject(AgentsService) private readonly agents: AgentsService) {}

  /** Called when someone opens an agent's link (/r/CODE). */
  @Post('click')
  @HttpCode(200)
  async click(@Body() body: unknown, @ClientIp() ip: string) {
    const { code } = parse(z.object({ code: referralCode }), body);
    if (!(await this.agents.recordClick(code, ip)) && !(await this.agents.isWorkerCode(code))) throw new NotFoundException({ message: 'Unknown referral code', reason: 'unknown_code' });
    return { ok: true };
  }
}

@Controller({ path: 'agent', version: '1' })
@UseGuards(PlayerGuard)
export class AgentController {
  constructor(
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(AgentLevelsService) private readonly levels: AgentLevelsService,
  ) {}

  @Get()
  async me(@CurrentPlayer() p: PlayerIdentity) {
    const a = await this.agents.requireAgent(p.id);
    // Commission rates and maximums are known to staff only: agents never see them.
    return { id: a.id, code: a.code, displayName: a.displayName, status: a.status, levels: await this.levels.progress(a.id) };
  }

  @Get('stats')
  async stats(@CurrentPlayer() p: PlayerIdentity, @Query() query: Record<string, unknown>) {
    const a = await this.agents.requireAgent(p.id);
    const q = parse(periodQuery, query);
    return this.agents.stats(a.id, this.agents.period(q.period, q.from, q.to));
  }

  @Get('customers')
  async customers(@CurrentPlayer() p: PlayerIdentity, @Query() query: Record<string, unknown>) {
    const a = await this.agents.requireAgent(p.id);
    const q = parse(pageQuery, query);
    return this.agents.customers(a.id, this.agents.period(q.period, q.from, q.to), q.page, q.pageSize);
  }

  @Get('customers/:id')
  async customer(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number) {
    const a = await this.agents.requireAgent(p.id);
    return this.agents.customer(a.id, id);
  }
}

/** Percent with up to 2 decimals (25 = 25%) and US dollars with cents (3 = $3.00). */
const percent = z.number().min(0).max(100).multipleOf(0.01);
const dollars = z.number().min(0).max(10_000).multipleOf(0.01);
const createSchema = z.object({
  phone: z.string().trim().min(4).max(40),
  displayName: z.string().trim().min(2).max(80),
});
const updateSchema = z
  .object({
    status: z.enum(['active', 'suspended']),
    displayName: z.string().trim().min(2).max(80),
    firstDepositPercent: percent,
    firstDepositCapUsd: dollars,
    ticketStakePercent: percent,
    ticketCapUsd: dollars,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
const levelsSchema = z.object({
  enabled: z.boolean(),
  depositedOnly: z.boolean(),
  levels: z
    .array(
      z.object({
        minSignups: z.number().int().min(0).max(1_000_000),
        firstDepositPercent: z.number().min(0).max(100),
        firstDepositCapUsd: z.number().min(0).max(100_000),
        ticketStakePercent: z.number().min(0).max(100),
        ticketCapUsd: z.number().min(0).max(100_000),
      }),
    )
    .min(1)
    .max(10),
});
const toBp = (pct: number) => Math.round(pct * 100);
const toCents = (usd: number) => Math.round(usd * 100);

@Controller('admin/agents')
@UseGuards(AdminGuard)
export class AdminAgentsController {
  constructor(
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AgentLevelsService) private readonly levels: AgentLevelsService,
  ) {}

  @Get()
  async list() {
    return { data: await this.agents.list() };
  }

  /** Commission levels by sign-ups. */
  @Get('levels')
  async getLevels() {
    return this.levels.get();
  }

  @Patch('levels')
  @Roles('owner', 'admin')
  async setLevels(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(levelsSchema, body);
    const levels = v.levels.map((l) => ({
      minSignups: l.minSignups,
      firstDepositRateBp: toBp(l.firstDepositPercent),
      firstDepositCapCents: toCents(l.firstDepositCapUsd),
      ticketStakeRateBp: toBp(l.ticketStakePercent),
      ticketCapCents: toCents(l.ticketCapUsd),
    }));
    const problem = agentLevelsProblem(levels);
    if (problem) throw new BadRequestException({ message: problem, reason: 'invalid_levels' });
    const saved = await this.levels.set({ enabled: v.enabled, depositedOnly: v.depositedOnly, levels }, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'agent.levels', entity: 'agent', details: { ...saved }, ip });
    return saved;
  }

  @Post()
  @Roles('owner', 'admin')
  async create(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(createSchema, body);
    const phone = normalizePhone(v.phone, 'ZW');
    if (!phone) throw new NotFoundException({ message: 'Enter the agent’s phone number in international format, e.g. +263 77 123 4567', reason: 'invalid_phone' });
    const row = await this.agents.create({ phone: phone.e164, displayName: v.displayName });
    await this.audit.record({ adminId: admin.id, action: 'agent.create', entity: 'agent', entityId: row.id, details: { code: row.code }, ip });
    return row;
  }

  /** Add sign-ups to (or take them off) an agent's count by hand; counts for their level, dashboard and competitions. */
  @Post(':id/signups')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async adjustSignups(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ delta: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'Type a number other than 0'), reason: z.string().trim().min(3).max(300) }), body);
    const r = await this.agents.adjustSignups(id, v.delta, v.reason, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'agent.signups_adjust', entity: 'agent', entityId: id, details: { ...v, total: r.signups }, ip });
    return r;
  }

  @Post(':id/new-link')
  @Roles('owner', 'admin')
  async newLink(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const row = await this.agents.newCode(id);
    await this.audit.record({ adminId: admin.id, action: 'agent.new_link', entity: 'agent', entityId: id, ip });
    return row;
  }

  @Patch(':id')
  @Roles('owner', 'admin')
  async update(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(updateSchema, body);
    const row = await this.agents.update(id, {
      status: v.status,
      displayName: v.displayName,
      ...(v.firstDepositPercent !== undefined && { firstDepositRateBp: toBp(v.firstDepositPercent) }),
      ...(v.firstDepositCapUsd !== undefined && { firstDepositCapCents: toCents(v.firstDepositCapUsd) }),
      ...(v.ticketStakePercent !== undefined && { ticketStakeRateBp: toBp(v.ticketStakePercent) }),
      ...(v.ticketCapUsd !== undefined && { ticketCapCents: toCents(v.ticketCapUsd) }),
    });
    await this.audit.record({ adminId: admin.id, action: 'agent.update', entity: 'agent', entityId: id, details: v, ip });
    return row;
  }
}

/* ---------------- agent competitions ---------------- */

@Controller({ path: 'agent/competitions', version: '1' })
@UseGuards(PlayerGuard)
export class AgentCompetitionsController {
  constructor(
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(CompetitionsService) private readonly comps: CompetitionsService,
  ) {}

  @Get()
  async mine(@CurrentPlayer() p: PlayerIdentity) {
    const a = await this.agents.requireAgent(p.id);
    return { data: await this.comps.forAgent(a.id) };
  }
}

const competitionSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional(),
  metric: z.enum(COMPETITION_METRICS),
  startsAt: z.string().datetime({ offset: true }).transform((v) => new Date(v)),
  endsAt: z.string().datetime({ offset: true }).transform((v) => new Date(v)),
  tiers: z.array(z.object({ target: z.number(), rewardCents: z.number() })),
  /** depositing_signups only: the minimum each sign-up must deposit during the competition. */
  minDepositCents: z.number().int().min(0).max(100_000_000).optional(),
  /** "Target to beat" shown on the agents' leaderboard (same unit as the tiers); null = none. */
  targetToBeat: z.number().int().min(1).max(100_000_000_000).nullable().optional(),
  /** Prizes only for agents who reach the target to beat. */
  targetRequired: z.boolean().optional(),
});

@Controller('admin/agent-competitions')
@UseGuards(AdminGuard)
export class AdminCompetitionsController {
  constructor(
    @Inject(CompetitionsService) private readonly comps: CompetitionsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list() {
    return { data: await this.comps.list() };
  }

  @Get(':id')
  leaderboard(@Param('id', ParseIntPipe) id: number) {
    return this.comps.leaderboard(id);
  }

  @Post()
  @Roles('owner', 'admin')
  async create(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(competitionSchema, body);
    const row = await this.comps.create(v, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'competition.create', entity: 'competition', entityId: row.id, details: { name: row.name, metric: row.metric, tiers: row.tiers, minDepositCents: row.minDepositCents }, ip });
    return row;
  }

  @Patch(':id')
  @Roles('owner', 'admin')
  async update(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(
      z.object({ active: z.boolean().optional(), targetToBeat: z.number().int().min(1).max(100_000_000_000).nullable().optional(), targetRequired: z.boolean().optional() }),
      body,
    );
    let row = v.active !== undefined ? await this.comps.setActive(id, v.active) : null;
    if (v.targetToBeat !== undefined || v.targetRequired !== undefined) row = await this.comps.setTarget(id, v.targetToBeat, v.targetRequired);
    await this.audit.record({ adminId: admin.id, action: 'competition.update', entity: 'competition', entityId: id, details: v, ip });
    return row;
  }

  @Delete(':id')
  @Roles('owner', 'admin')
  async remove(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const row = await this.comps.remove(id);
    await this.audit.record({ adminId: admin.id, action: 'competition.delete', entity: 'competition', entityId: id, details: { name: row.name }, ip });
    return { ok: true };
  }

  /** Creates the ready-made set of hard competitions (skips any already running). */
  @Post('presets')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async presets(@CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.comps.createPresets(admin.id);
    await this.audit.record({ adminId: admin.id, action: 'competition.presets', details: r, ip });
    return r;
  }

  /** Check progress and pay reached levels now (the worker also does this every 10 minutes). */
  @Post('evaluate')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async evaluate(@CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.comps.evaluateAll();
    await this.audit.record({ adminId: admin.id, action: 'competition.evaluate', details: r, ip });
    return r;
  }
}

import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { describePlan, normalizePhone, PERIOD_PRESETS } from '@betpro/shared';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { AgentsService } from './agents.service';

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
    if (!(await this.agents.recordClick(code, ip))) throw new NotFoundException({ message: 'Unknown referral code', reason: 'unknown_code' });
    return { ok: true };
  }
}

@Controller({ path: 'agent', version: '1' })
@UseGuards(PlayerGuard)
export class AgentController {
  constructor(@Inject(AgentsService) private readonly agents: AgentsService) {}

  @Get()
  async me(@CurrentPlayer() p: PlayerIdentity) {
    const a = await this.agents.requireAgent(p.id);
    // Caps apply silently: agents get the plain description only, never the maximum amounts.
    const plan = { firstDepositRateBp: a.firstDepositRateBp, firstDepositCapCents: a.firstDepositCapCents, ticketStakeRateBp: a.ticketStakeRateBp, ticketCapCents: a.ticketCapCents };
    return { id: a.id, code: a.code, displayName: a.displayName, status: a.status, planText: describePlan(plan) };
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
const toBp = (pct: number) => Math.round(pct * 100);
const toCents = (usd: number) => Math.round(usd * 100);

@Controller('admin/agents')
@UseGuards(AdminGuard)
export class AdminAgentsController {
  constructor(
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list() {
    return { data: await this.agents.list() };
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

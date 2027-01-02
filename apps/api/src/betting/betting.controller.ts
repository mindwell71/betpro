import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { agents, and, eq, users, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { BettingService } from './betting.service';
import { CashoutService } from './cashout.service';

const comboSchema = z.object({
  selectionIds: z.array(z.number().int().positive()).min(2).max(3),
  odds: z.number().min(1.001).max(100_000),
});

const placeSchema = z.object({
  selections: z
    .array(z.object({ selectionId: z.number().int().positive(), odds: z.number().min(1.001).max(100_000) }))
    .max(50)
    .default([]),
  /** COMBINED selections (2-3 picks from the same match, one price). */
  combos: z.array(comboSchema).max(20).default([]),
  stake: z.number().positive().max(1_000_000).multipleOf(0.01),
  acceptHigherOdds: z.boolean().default(true),
  clientRequestId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  freeBetId: z.number().int().positive().optional(),
  /** Pay the stake from the bonus account (a bonus ticket). */
  useBonus: z.boolean().optional(),
});

const listSchema = z.object({
  /** cancelled_free: free-bet and bonus tickets cancelled because the player asked for a withdrawal. */
  status: z.enum(['open', 'won', 'lost', 'void', 'cashed_out', 'cancelled_free']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

@Controller({ path: 'betting', version: '1' })
export class BettingInfoController {
  constructor(@Inject(BettingService) private readonly betting: BettingService) {}

  /** Book bet: saves the slip's picks under a short code (no account needed). */
  @Post('bookings')
  @HttpCode(201)
  book(@Body() body: unknown) {
    const leg = z.object({ selectionId: z.number().int().positive(), odds: z.number().positive().max(100000) }).passthrough();
    const v = parse(
      z.object({
        selections: z.array(leg.extend({ eventId: z.number().int().positive() })).max(30),
        combos: z.array(z.object({ eventId: z.number().int().positive(), odds: z.number().positive(), legs: z.array(leg).min(2).max(3) }).passthrough()).max(30).default([]),
      }),
      body,
    );
    if (v.selections.length + v.combos.length === 0) throw new BadRequestException({ message: 'Add picks to your slip first', reason: 'empty_slip' });
    if (JSON.stringify(v).length > 60_000) throw new BadRequestException({ message: 'This slip is too big to book', reason: 'too_big' });
    return this.betting.bookSlip(v, null);
  }

  /** Loads a booking code into a slip, with today's prices. */
  @Get('bookings/:code')
  loadBooking(@Param('code') code: string) {
    if (!/^[A-Za-z0-9]{4,12}$/.test(code)) throw new NotFoundException({ message: 'No booking with this code', reason: 'booking_not_found' });
    return this.betting.loadBooking(code);
  }

  /** The COMBINED price for some picks of one match (shown while the player builds it). */
  @Post('combined/quote')
  @HttpCode(200)
  async quoteCombined(@Body() body: unknown) {
    const { selectionIds } = parse(z.object({ selectionIds: z.array(z.number().int().positive()).min(1).max(3) }), body);
    const q = await this.betting.quoteCombined(selectionIds);
    if (!q.ok) return { ok: false, reason: q.reason, message: q.message };
    return { ok: true, odds: q.odds, selections: q.legs, eventId: q.eventId };
  }

  @Get('limits')
  limits() {
    return this.betting.limits();
  }
}

@Controller({ path: 'tickets', version: '1' })
@UseGuards(PlayerGuard)
export class TicketsController {
  constructor(
    @Inject(BettingService) private readonly betting: BettingService,
    @Inject(CashoutService) private readonly cashouts: CashoutService,
  ) {}

  @Post()
  @HttpCode(201)
  place(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown) {
    const v = parse(placeSchema, body);
    return this.betting.place(p.id, {
      selections: v.selections,
      stakeCents: Math.round(v.stake * 100),
      acceptHigherOdds: v.acceptHigherOdds,
      clientRequestId: v.clientRequestId,
      freeBetId: v.freeBetId,
      useBonus: v.useBonus,
      combos: v.combos,
    });
  }

  /** My tickets; open ones carry the current cash-out offer (or why there is none). */
  @Get()
  async list(@CurrentPlayer() p: PlayerIdentity, @Query() query: Record<string, unknown>) {
    const q = parse(listSchema, query);
    const r = await this.betting.list({ userId: p.id, status: q.status, hideRemoved: true }, q.page, q.pageSize);
    const data = await Promise.all(r.data.map(async (t) => (t.status === 'open' ? { ...t, cashout: await this.offer(p.id, t.id) } : t)));
    return { ...r, data };
  }

  private async offer(userId: number, ticketId: number) {
    const q = await this.cashouts.quote(userId, ticketId);
    return q.available ? { available: true, amountCents: q.amountCents } : { available: false, reason: q.reason };
  }

  @Get(':id')
  async one(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number) {
    const t = await this.betting.ticket(p.id, id);
    return t.status === 'open' ? { ...t, cashout: await this.offer(p.id, id) } : t;
  }

  /** Remove a settled ticket from My bets (records are kept; staff still see it). */
  @Post(':id/delete')
  @HttpCode(200)
  hide(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number) {
    return this.betting.hideTicket(p.id, id);
  }

  @Get(':id/cashout')
  cashoutQuote(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number) {
    return this.offer(p.id, id);
  }

  /** Accept the offer shown to the player (amount in cents). Never pays more than that. */
  @Post(':id/cashout')
  @HttpCode(200)
  cashout(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number, @Body() body: unknown) {
    const { amountCents } = parse(z.object({ amountCents: z.number().int().positive().max(1_000_000_000) }), body);
    return this.cashouts.cashout(p.id, id, amountCents);
  }
}

/** An agent reading the tickets of one of their own customers. */
@Controller({ path: 'agent/customers', version: '1' })
@UseGuards(PlayerGuard)
export class AgentCustomerTicketsController {
  constructor(
    @Inject(BettingService) private readonly betting: BettingService,
    @Inject(DB) private readonly handle: DbHandle,
  ) {}

  @Get(':id/tickets')
  async tickets(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) customerId: number, @Query() query: Record<string, unknown>) {
    const [agent] = await this.handle.db.select({ id: agents.id }).from(agents).where(eq(agents.userId, p.id));
    if (!agent) throw new ForbiddenException({ message: 'This account is not an agent', reason: 'not_agent' });
    const [customer] = await this.handle.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, customerId), eq(users.referredByAgentId, agent.id)));
    if (!customer) throw new NotFoundException('Customer not found');
    const q = parse(listSchema, query);
    const list = await this.betting.list({ userId: customerId, status: q.status }, q.page, q.pageSize);
    // Agents don't need internal ids of other players.
    return { ...list, data: list.data.map(({ userId: _u, ...t }) => t) };
  }
}

@Controller('admin/tickets')
@UseGuards(AdminGuard)
export class AdminTicketsController {
  constructor(
    @Inject(BettingService) private readonly betting: BettingService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  list(@Query() query: Record<string, unknown>) {
    const q = parse(listSchema.extend({ userId: z.coerce.number().int().positive().optional() }), query);
    return this.betting.list({ status: q.status, userId: q.userId }, q.page, q.pageSize);
  }

  /** One losing match refunds paid: totals and the most recent ones, for the admin Loss refunds page. */
  @Get('one-loss-refunds')
  oneLossRefunds(@Query() query: Record<string, unknown>) {
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }), query);
    return this.betting.oneLossRefundReport(q.limit);
  }

  /** Markets with no automatic rule (corners, cards, scorers…) that are waiting for staff to enter the result. */
  @Get('staff-markets')
  staffMarkets(@Query() query: Record<string, unknown>) {
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) }), query);
    return this.betting.staffMarketsToSettle(q.limit);
  }

  /** Enter the result of one such market (every option won, lost or void); tickets are settled straight away. */
  @Post('staff-markets/:marketId')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async staffResult(@Param('marketId', ParseIntPipe) marketId: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { results } = parse(
      z.object({ results: z.array(z.object({ selectionId: z.number().int().positive(), result: z.enum(['won', 'lost', 'void', 'half_won', 'half_lost']) })).min(1).max(500) }),
      body,
    );
    const settled = await this.betting.setStaffResults(marketId, results, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'market.staff_result', entity: 'market', entityId: marketId, details: { results, settled }, ip });
    return settled;
  }

  /** A ticket's selections with every settlement decision (what decided it, the data, who and why). */
  @Get(':id/settlement')
  settlement(@Param('id', ParseIntPipe) id: number) {
    return this.betting.settlementReview(id);
  }

  /** Correct the result of one selection (with a reason); the ticket is recalculated straight away. */
  @Post('selections/:id/correct')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async correct(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ result: z.enum(['won', 'lost', 'void', 'half_won', 'half_lost']), reason: z.string().trim().min(5, 'Say why (at least 5 characters)').max(300) }), body);
    const r = await this.betting.correctSelection(id, v.result, v.reason, { adminId: admin.id, source: 'correction' });
    await this.audit.record({ adminId: admin.id, action: 'settlement.correct', entity: 'ticket', entityId: r.ticketId, details: { ticketSelectionId: id, result: v.result, reason: v.reason, changed: r.changed, status: r.status }, ip });
    return r;
  }

  /** Settle every ticket whose matches have results now (the worker also does this on a schedule). */
  @Post('settle')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async settle(@CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const result = await this.betting.settlePending();
    await this.audit.record({ adminId: admin.id, action: 'ticket.settle_run', details: result, ip });
    return result;
  }

  @Post(':id/void')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async void(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Give a reason').max(200) }), body);
    await this.betting.voidTicket(id, reason);
    await this.audit.record({ adminId: admin.id, action: 'ticket.void', entity: 'ticket', entityId: id, details: { reason }, ip });
    return this.betting.ticket(null, id);
  }
}

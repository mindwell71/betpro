import { Body, Controller, Get, HttpCode, Inject, Module, NotFoundException, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { eq, users, type DbHandle } from '@betpro/db';
import { normalizePhone } from '@betpro/shared';
import { DB } from '../db/db.module';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { WalletModule } from '../wallet/wallet.module';
import { PromotionsService } from './promotions.service';
import { FraudService } from '../fraud/fraud.service';

const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(25);
const dateOrNull = z
  .string()
  .datetime({ offset: true })
  .nullable()
  .optional()
  .transform((v) => (v ? new Date(v) : v === null ? null : undefined));

const createSchema = z.object({
  type: z.enum(['deposit', 'cashback', 'big_friday', 'offer']),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional(),
  rules: z.record(z.unknown()),
  active: z.boolean().default(false),
  startsAt: dateOrNull,
  endsAt: dateOrNull,
});
const updateSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).nullable(),
    rules: z.record(z.unknown()),
    active: z.boolean(),
    startsAt: dateOrNull,
    endsAt: dateOrNull,
  })
  .partial();

@Controller({ path: 'promotions', version: '1' })
export class PublicPromotionsController {
  constructor(@Inject(PromotionsService) private readonly promos: PromotionsService) {}

  @Get()
  async list() {
    return { data: await this.promos.publicList() };
  }
}

@Controller({ path: 'offers', version: '1' })
@UseGuards(PlayerGuard)
export class PlayerOffersController {
  constructor(
    @Inject(PromotionsService) private readonly promos: PromotionsService,
    @Inject(FraudService) private readonly fraud: FraudService,
  ) {}

  @Get()
  async list(@CurrentPlayer() p: PlayerIdentity) {
    return { data: await this.promos.playerOffers(p.id) };
  }

  @Post(':id/claim')
  @HttpCode(200)
  claim(@Param('id', ParseIntPipe) id: number, @CurrentPlayer() p: PlayerIdentity, @ClientIp() ip: string) {
    return this.promos.claimOffer(p.id, id, ip, this.fraud);
  }
}

@Controller({ path: 'free-bets', version: '1' })
@UseGuards(PlayerGuard)
export class PlayerFreeBetsController {
  constructor(@Inject(PromotionsService) private readonly promos: PromotionsService) {}

  @Get()
  async list(@CurrentPlayer() p: PlayerIdentity) {
    return { data: await this.promos.availableFreeBets(p.id) };
  }
}

@Controller('admin/promotions')
@UseGuards(AdminGuard)
export class AdminPromotionsController {
  constructor(
    @Inject(PromotionsService) private readonly promos: PromotionsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list() {
    return { data: await this.promos.list() };
  }

  @Get('grants')
  grants(@Query() query: Record<string, unknown>) {
    const q = parse(z.object({ promotionId: z.coerce.number().int().positive().optional(), page, pageSize }), query);
    return this.promos.grants(q.promotionId ?? null, q.page, q.pageSize);
  }

  @Post()
  @Roles('owner', 'admin')
  async create(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(createSchema, body);
    const row = await this.promos.create({ ...v, startsAt: v.startsAt ?? null, endsAt: v.endsAt ?? null }, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'promotion.create', entity: 'promotion', entityId: row.id, details: { type: row.type, name: row.name, rules: row.rules, active: row.active }, ip });
    return row;
  }

  @Patch(':id')
  @Roles('owner', 'admin')
  async update(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(updateSchema, body);
    const row = await this.promos.update(id, v);
    await this.audit.record({ adminId: admin.id, action: 'promotion.update', entity: 'promotion', entityId: id, details: v, ip });
    return row;
  }

  /** Give a claimable offer to every active player now (no target needed). */
  @Post(':id/give-all')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async giveAll(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.promos.giveOfferToAll(id, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'promotion.give_all', entity: 'promotion', entityId: id, details: r, ip });
    return r;
  }

  /** Take back the unused part of this offer's rewards from every player, now. */
  @Post(':id/take-back')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async takeBack(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.promos.takeBackOffer(id);
    await this.audit.record({ adminId: admin.id, action: 'promotion.take_back', entity: 'promotion', entityId: id, details: r, ip });
    return r;
  }

  /** Run cashback / Big Friday / free-bet expiry now (the worker also runs it every 10 minutes). */
  @Post('run')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async run(@CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.promos.runScheduled();
    await this.audit.record({ adminId: admin.id, action: 'promotion.run', details: r, ip });
    return r;
  }
}

const grantSchema = z.object({
  phone: z.string().trim().min(4).max(40),
  amountUsd: z.number().positive().max(10_000).multipleOf(0.01),
  minOdds: z.number().min(1).max(1000).default(1),
  expiryDays: z.number().int().min(1).max(365).default(7),
  note: z.string().trim().min(3, 'Add a short note').max(150),
  requestId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
});

@Controller('admin/free-bets')
@UseGuards(AdminGuard)
export class AdminFreeBetsController {
  constructor(
    @Inject(PromotionsService) private readonly promos: PromotionsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DB) private readonly handle: DbHandle,
  ) {}

  @Get()
  list(@Query() query: Record<string, unknown>) {
    const q = parse(z.object({ status: z.enum(['available', 'used', 'expired', 'cancelled']).optional(), userId: z.coerce.number().int().positive().optional(), page, pageSize }), query);
    return this.promos.listFreeBets({ status: q.status, userId: q.userId }, q.page, q.pageSize);
  }

  @Post()
  @Roles('owner', 'admin')
  async grant(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(grantSchema, body);
    const phone = normalizePhone(v.phone, 'ZW');
    const [u] = phone ? await this.handle.db.select({ id: users.id }).from(users).where(eq(users.phone, phone.e164)) : [];
    if (!u) throw new NotFoundException({ message: 'No player has registered with this phone number', reason: 'no_player' });
    const amountCents = Math.round(v.amountUsd * 100);
    const r = await this.promos.grantFreeBet({ userId: u.id, amountCents, minOddsMilli: Math.round(v.minOdds * 1000), expiryDays: v.expiryDays, note: v.note, requestId: v.requestId }, admin.id);
    if (r.granted) await this.audit.record({ adminId: admin.id, action: 'free_bet.grant', entity: 'player', entityId: u.id, details: { amountCents, note: v.note, freeBetId: r.freeBetId }, ip });
    return { ...r, userId: u.id };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async cancel(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    await this.promos.cancelFreeBet(id);
    await this.audit.record({ adminId: admin.id, action: 'free_bet.cancel', entity: 'free_bet', entityId: id, ip });
    return { ok: true };
  }
}

@Module({
  imports: [AdminModule, AuthModule, WalletModule],
  controllers: [PublicPromotionsController, PlayerFreeBetsController, PlayerOffersController, AdminPromotionsController, AdminFreeBetsController],
  providers: [PromotionsService],
  exports: [PromotionsService],
})
export class PromotionsModule {}

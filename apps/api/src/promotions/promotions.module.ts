import { Body, Controller, Delete, Get, HttpCode, HttpException, HttpStatus, Inject, Module, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { audienceSchema, describeAudience } from '@betpro/shared';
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

  /** Wrong promo codes per player in the last hour (stops guessing codes). */
  private readonly wrongCodes = new Map<number, number[]>();

  @Post('redeem-code')
  @HttpCode(200)
  async redeem(@Body() body: unknown, @CurrentPlayer() p: PlayerIdentity, @ClientIp() ip: string) {
    const { code } = parse(z.object({ code: z.string().trim().min(1).max(40) }), body);
    const hourAgo = Date.now() - 3_600_000;
    const recent = (this.wrongCodes.get(p.id) ?? []).filter((t) => t > hourAgo);
    if (recent.length >= 10) throw new HttpException({ message: 'Too many wrong promo codes. Try again in an hour.', reason: 'rate_limited' }, HttpStatus.TOO_MANY_REQUESTS);
    try {
      return await this.promos.redeemCode(p.id, code, ip, this.fraud);
    } catch (e) {
      if ((e as { getResponse?: () => { reason?: string } }).getResponse?.()?.reason === 'invalid_code') this.wrongCodes.set(p.id, [...recent, Date.now()]);
      throw e;
    }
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

  /** How many active players meet these "who can get it" conditions right now. */
  @Post('audience-size')
  @HttpCode(200)
  async audienceSize(@Body() body: unknown) {
    const { audience } = parse(z.object({ audience: audienceSchema }), body);
    return { players: await this.promos.audienceSize(audience), forWho: describeAudience(audience) };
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

  @Delete(':id')
  @Roles('owner', 'admin')
  async remove(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const p = await this.promos.remove(id);
    await this.audit.record({ adminId: admin.id, action: 'promotion.delete', entity: 'promotion', entityId: id, details: { name: p.name, type: p.type }, ip });
    return { ok: true };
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

const requestId = z.string().regex(/^[A-Za-z0-9-]{8,40}$/);
const freeSpinsSchema = z.object({
  audience: audienceSchema,
  spins: z.number().int().min(1).max(1000),
  spinValueCents: z.number().int().min(1).max(100_000),
  days: z.number().int().min(1).max(365),
  requestId,
});
/** Most bonus one bulk grant can give (or take back) per player. */
export const BULK_MAX_CENTS = 50_000;
const bulkBase = z.object({ what: z.enum(['give', 'take']), audience: audienceSchema, amountCents: z.number().int().min(1).max(BULK_MAX_CENTS) });
const bulkSchema = bulkBase.extend({
  name: z.string().trim().min(2).max(80),
  wagering: z.number().min(0).max(50).default(0),
  message: z.string().trim().max(300).optional(),
  requestId,
});

/**
 * Rewards for everyone (or a group chosen by conditions, never a hand-picked player): Aviator
 * free spins and bulk bonus. Suspended and frozen players are always left out.
 */
@Controller('admin')
@UseGuards(AdminGuard)
export class AdminBulkRewardsController {
  constructor(
    @Inject(PromotionsService) private readonly promos: PromotionsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Post('free-spins/give')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async giveSpins(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(freeSpinsSchema, body);
    const r = await this.promos.giveFreeSpins(v, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'free_spins.give', details: { ...v, forWho: describeAudience(v.audience), ...r }, ip });
    return r;
  }

  @Post('bulk-bonus/preview')
  @HttpCode(200)
  async preview(@Body() body: unknown) {
    const v = parse(bulkBase, body);
    return { ...(await this.promos.bulkPreview(v)), forWho: describeAudience(v.audience) };
  }

  @Post('bulk-bonus')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async bulk(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(bulkSchema, body);
    const r = await this.promos.bulkBonus(v, admin.id);
    await this.audit.record({ adminId: admin.id, action: v.what === 'give' ? 'bonus.bulk_give' : 'bonus.bulk_take', details: { ...v, forWho: describeAudience(v.audience), ...r }, ip });
    return r;
  }
}

/** Free bets come only from promotions (same rules for all customers); staff can list and cancel them. */
@Controller('admin/free-bets')
@UseGuards(AdminGuard)
export class AdminFreeBetsController {
  constructor(
    @Inject(PromotionsService) private readonly promos: PromotionsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  list(@Query() query: Record<string, unknown>) {
    const q = parse(z.object({ status: z.enum(['available', 'used', 'expired', 'cancelled']).optional(), userId: z.coerce.number().int().positive().optional(), page, pageSize }), query);
    return this.promos.listFreeBets({ status: q.status, userId: q.userId }, q.page, q.pageSize);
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
  controllers: [PublicPromotionsController, PlayerFreeBetsController, PlayerOffersController, AdminPromotionsController, AdminFreeBetsController, AdminBulkRewardsController],
  providers: [PromotionsService],
  exports: [PromotionsService],
})
export class PromotionsModule {}

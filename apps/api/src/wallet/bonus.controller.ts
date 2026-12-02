import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { eq, users, type DbHandle } from '@betpro/db';
import { normalizePhone } from '@betpro/shared';
import { DB } from '../db/db.module';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { BonusService } from './bonus.service';

@Controller({ path: 'bonuses', version: '1' })
@UseGuards(PlayerGuard)
export class PlayerBonusController {
  constructor(@Inject(BonusService) private readonly bonus: BonusService) {}

  /** Bonus balance, each bonus with its expiry, the bonus ticket rules and free spins. */
  @Get()
  overview(@CurrentPlayer() p: PlayerIdentity) {
    return this.bonus.overview(p.id);
  }
}

const pageQuery = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50) });
const requestId = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);
const phone = z.string().trim().min(4).max(40);
const note = z.string().trim().min(3, 'Add a short note explaining this').max(80);
const giveBonusSchema = z.object({ phone, amountUsd: z.number().positive().max(10_000).multipleOf(0.01), expiryDays: z.number().int().min(1).max(365).optional(), wagering: z.number().int().min(0).max(50).optional(), note, requestId });
const giveSpinsSchema = z.object({ phone, spins: z.number().int().min(1).max(1000), spinValueUsd: z.number().positive().max(1000).multipleOf(0.01).optional(), expiryDays: z.number().int().min(1).max(90).optional(), note, requestId });

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminBonusController {
  constructor(
    @Inject(BonusService) private readonly bonus: BonusService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DB) private readonly handle: DbHandle,
  ) {}

  private async playerId(input: string) {
    const p = normalizePhone(input, 'ZW');
    const [u] = p ? await this.handle.db.select({ id: users.id }).from(users).where(eq(users.phone, p.e164)) : [];
    if (!u) throw new NotFoundException({ message: 'No player has registered with this phone number', reason: 'no_player' });
    return u.id;
  }

  @Get('bonuses')
  bonuses(@Query() query: Record<string, unknown>) {
    const q = parse(pageQuery, query);
    return this.bonus.listBonuses(q.page, q.pageSize);
  }

  @Post('bonuses')
  @Roles('owner', 'admin')
  async give(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(giveBonusSchema, body);
    const userId = await this.playerId(v.phone);
    const amountCents = Math.round(v.amountUsd * 100);
    const r = await this.bonus.giveBonus(admin.id, { userId, amountCents, expiryDays: v.expiryDays, wagering: v.wagering, note: v.note, requestId: v.requestId });
    if (r.given) await this.audit.record({ adminId: admin.id, action: 'bonus.give', entity: 'player', entityId: userId, details: { amountCents, note: v.note }, ip });
    return { ...r, userId };
  }

  @Get('free-spins')
  freeSpins(@Query() query: Record<string, unknown>) {
    const q = parse(pageQuery, query);
    return this.bonus.listFreeSpins(q.page, q.pageSize);
  }

  @Post('free-spins')
  @Roles('owner', 'admin')
  async giveSpins(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(giveSpinsSchema, body);
    const userId = await this.playerId(v.phone);
    const r = await this.bonus.giveFreeSpins(admin.id, { userId, spins: v.spins, spinValueCents: v.spinValueUsd ? Math.round(v.spinValueUsd * 100) : undefined, expiryDays: v.expiryDays, note: v.note, requestId: v.requestId });
    await this.audit.record({ adminId: admin.id, action: 'free_spins.give', entity: 'player', entityId: userId, details: { spins: v.spins, spinValueCents: r.spinValueCents, note: v.note }, ip });
    return { ...r, userId };
  }

  @Post('free-spins/:id/cancel')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async cancelSpins(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    await this.bonus.cancelFreeSpins(id);
    await this.audit.record({ adminId: admin.id, action: 'free_spins.cancel', entity: 'free_spins', entityId: id, ip });
    return { ok: true };
  }
}

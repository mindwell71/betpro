import { Controller, Get, HttpCode, Inject, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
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

/**
 * Staff can see bonuses and free spins and cancel unused free spins, but cannot give them to a
 * chosen player: every bonus comes from a promotion whose rules apply to all customers.
 */
@Controller('admin')
@UseGuards(AdminGuard)
export class AdminBonusController {
  constructor(
    @Inject(BonusService) private readonly bonus: BonusService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get('bonuses')
  bonuses(@Query() query: Record<string, unknown>) {
    const q = parse(pageQuery, query);
    return this.bonus.listBonuses(q.page, q.pageSize);
  }


  @Get('free-spins')
  freeSpins(@Query() query: Record<string, unknown>) {
    const q = parse(pageQuery, query);
    return this.bonus.listFreeSpins(q.page, q.pageSize);
  }


  /** Delete a player's active bonus: the unused part goes back to the company. */
  @Post('bonuses/:id/delete')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async deleteBonus(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const r = await this.bonus.deleteGrant(id, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'bonus.delete', entity: 'bonus', entityId: id, details: r, ip });
    return r;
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

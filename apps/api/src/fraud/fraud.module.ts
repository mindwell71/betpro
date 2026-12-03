import { Body, Controller, Get, Global, HttpCode, Inject, Module, Param, ParseIntPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { fraudSettingsSchema } from '@betpro/shared';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { FraudService } from './fraud.service';

const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(25);

@Controller('admin/fraud')
@UseGuards(AdminGuard)
export class AdminFraudController {
  constructor(
    @Inject(FraudService) private readonly fraud: FraudService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get('alerts')
  alerts(@Query() query: Record<string, unknown>) {
    const q = parse(z.object({ status: z.enum(['open', 'cleared', 'confirmed']).optional(), page, pageSize }), query);
    return this.fraud.list(q);
  }

  @Post('alerts/:id/:decision')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async review(@Param('id', ParseIntPipe) id: number, @Param('decision') decision: string, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const d = parse(z.enum(['clear', 'confirm']), decision);
    const v = parse(z.object({ note: z.string().trim().max(200).optional() }), body ?? {});
    const r = await this.fraud.review(id, d, v.note, admin.id);
    await this.audit.record({ adminId: admin.id, action: d === 'clear' ? 'fraud.clear' : 'fraud.confirm', entity: 'player', entityId: r.userId, details: { alertId: id, note: v.note }, ip });
    return r;
  }

  @Get('settings')
  settings() {
    return this.fraud.settings();
  }

  @Put('settings')
  @Roles('owner', 'admin')
  async save(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(fraudSettingsSchema, body);
    const saved = await this.fraud.saveSettings(v, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'fraud.settings', entity: 'settings', details: v, ip });
    return saved;
  }

  /** Freeze (no betting, withdrawals or claims) or unfreeze a player by hand. */
  @Post('players/:id/freeze')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async freeze(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ frozen: z.boolean(), reason: z.string().trim().max(200).optional() }), body);
    const r = await this.fraud.setFrozen(id, v.frozen, v.reason);
    await this.audit.record({ adminId: admin.id, action: v.frozen ? 'player.freeze' : 'player.unfreeze', entity: 'player', entityId: id, details: v.reason ? { reason: v.reason } : undefined, ip });
    return r;
  }
}

@Global()
@Module({
  imports: [AdminModule],
  controllers: [AdminFraudController],
  providers: [FraudService],
  exports: [FraudService],
})
export class FraudModule {}

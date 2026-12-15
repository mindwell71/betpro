import { Body, Controller, Get, HttpCode, Inject, Module, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { parse } from '../common/validation';
import { AuthModule } from '../auth/auth.module';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { WalletModule } from '../wallet/wallet.module';
import { AgentsModule } from '../agents/agents.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { ManualDepositsService } from './manual-deposits.service';

/**
 * EcoCash deposits by SMS are no longer offered (deposits go through Dischub). Staff can still
 * approve or reject the ones players made before, so their locked money is settled.
 */
@Controller('admin/manual-deposits')
@UseGuards(AdminGuard)
export class AdminManualDepositsController {
  constructor(
    @Inject(ManualDepositsService) private readonly deposits: ManualDepositsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@Query('status') status?: string) {
    const st = status === 'approved' || status === 'rejected' || status === 'all' ? status : 'pending';
    return { data: await this.deposits.list(st), pending: await this.deposits.pendingCount() };
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async approve(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { note } = parse(z.object({ note: z.string().trim().max(300).optional() }), body ?? {});
    const d = await this.deposits.approve(id, admin.id, note || null);
    await this.audit.record({ adminId: admin.id, action: 'manual_deposit.approve', entity: 'manual_deposit', entityId: id, details: { userId: d.userId, amountCents: d.amountCents, reference: d.reference, note: note ?? null }, ip });
    return { ok: true };
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async reject(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), body);
    const d = await this.deposits.reject(id, admin.id, reason);
    await this.audit.record({ adminId: admin.id, action: 'manual_deposit.reject', entity: 'manual_deposit', entityId: id, details: { userId: d.userId, amountCents: d.amountCents, reference: d.reference, reason, reversedCents: d.reversedCents }, ip });
    return { ok: true, reversedCents: d.reversedCents };
  }
}

@Module({
  imports: [AuthModule, AdminModule, WalletModule, AgentsModule, PromotionsModule],
  controllers: [AdminManualDepositsController],
  providers: [ManualDepositsService],
  exports: [ManualDepositsService],
})
export class ManualDepositsModule {}

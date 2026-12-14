import { Body, Controller, Get, HttpCode, Inject, Module, Param, ParseIntPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { parse } from '../common/validation';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { WalletModule } from '../wallet/wallet.module';
import { AgentsModule } from '../agents/agents.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { ManualDepositsService } from './manual-deposits.service';

const submitSchema = z.object({
  amountUsd: z.number().positive().max(1_000_000).multipleOf(0.01),
  senderPhone: z.string().trim().min(9).max(20),
  reference: z.string().trim().min(6).max(60),
  smsText: z.string().trim().min(20).max(1000),
  clientRequestId: z.string().trim().min(8).max(64),
});

@Controller({ path: 'manual-deposits', version: '1' })
@UseGuards(PlayerGuard)
export class PlayerManualDepositsController {
  constructor(@Inject(ManualDepositsService) private readonly deposits: ManualDepositsService) {}

  @Get()
  mine(@CurrentPlayer() p: PlayerIdentity) {
    return this.deposits.forPlayer(p.id);
  }

  @Post()
  @HttpCode(201)
  submit(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown) {
    return this.deposits.submit(p.id, parse(submitSchema, body));
  }
}

const cents = z.number().int().min(0).max(100_000_000);
const settingsSchema = z.object({
  enabled: z.boolean(),
  number: z.string().trim().max(20),
  accountName: z.string().trim().max(80),
  numbers: z.array(z.object({ number: z.string().trim().min(9).max(20), accountName: z.string().trim().max(80) })).max(20).default([]),
  minCents: cents.min(1),
  maxCents: cents.min(1),
  instantCredit: z.boolean(),
  instantMaxCents: cents,
  maxPendingCents: cents,
  maxPendingCount: z.number().int().min(1).max(20),
  noInstantAfterRejections: z.number().int().min(0).max(100),
});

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

  @Get('settings')
  settings() {
    return this.deposits.settings();
  }

  @Put('settings')
  @Roles('owner', 'admin')
  async saveSettings(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const saved = await this.deposits.saveSettings(parse(settingsSchema, body), admin.id);
    await this.audit.record({ adminId: admin.id, action: 'manual_deposits.settings', entity: 'settings', entityId: 'manualDeposits', details: { ...saved }, ip });
    return saved;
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
  controllers: [PlayerManualDepositsController, AdminManualDepositsController],
  providers: [ManualDepositsService],
  exports: [ManualDepositsService],
})
export class ManualDepositsModule {}

import { Body, Controller, Get, HttpCode, Inject, Module, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { depositRequestSchema, withdrawalRequestSchema } from '@betpro/shared';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { AdminModule } from '../admin/admin.module';
import { AuthModule } from '../auth/auth.module';
import { WalletModule } from '../wallet/wallet.module';
import { AgentsModule } from '../agents/agents.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { DISCHUB_FETCH, PaymentsService } from './payments.service';

@Controller({ path: 'payments', version: '1' })
export class PaymentsController {
  constructor(@Inject(PaymentsService) private readonly payments: PaymentsService) {}

  /** Methods and limits for the deposit / withdraw screen (public). */
  @Get('options')
  options() {
    return this.payments.options();
  }

}

@Controller({ path: 'payments', version: '1' })
@UseGuards(PlayerGuard)
export class PlayerPaymentsController {
  constructor(@Inject(PaymentsService) private readonly payments: PaymentsService) {}

  @Post('deposits')
  deposit(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown) {
    return this.payments.startDeposit(p.id, parse(depositRequestSchema, body));
  }

  @Get('deposits')
  deposits(@CurrentPlayer() p: PlayerIdentity) {
    return this.payments.myDeposits(p.id);
  }

  @Get('deposits/:id')
  depositStatus(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number) {
    return this.payments.deposit(p.id, id);
  }

  @Post('deposits/:id/cancel')
  @HttpCode(200)
  cancelDeposit(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number) {
    return this.payments.cancelDeposit(p.id, id);
  }

  @Post('withdrawals')
  withdraw(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown) {
    return this.payments.requestWithdrawal(p.id, parse(withdrawalRequestSchema, body));
  }

  /** What a withdrawal would cost right now: the fee (if too little was bet) and free bets that would be lost. */
  @Get('withdrawal-check')
  withdrawalCheck(@CurrentPlayer() p: PlayerIdentity) {
    return this.payments.withdrawalCheck(p.id);
  }

  @Get('withdrawals')
  withdrawals(@CurrentPlayer() p: PlayerIdentity) {
    return this.payments.myWithdrawals(p.id);
  }
}

const listQuery = z.object({
  status: z.string().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
const decisionSchema = z.object({ note: z.string().trim().max(200).optional() });

@Controller('admin/payments')
@UseGuards(AdminGuard)
export class AdminPaymentsController {
  constructor(
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get('deposits')
  deposits(@Query() query: Record<string, unknown>) {
    const q = parse(listQuery, query);
    const status = (['pending', 'paid', 'failed', 'cancelled', 'expired'] as const).find((s) => s === q.status) ?? null;
    return this.payments.adminDeposits(status, q.page, q.pageSize);
  }

  /** Ask Dischub now about a pending deposit (credits it if Dischub confirms it was paid). */
  @Post('deposits/:id/check')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async check(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const status = await this.payments.check(id);
    await this.audit.record({ adminId: admin.id, action: 'deposit.check', entity: 'payment', entityId: id, details: { status }, ip });
    return { status };
  }

  /** Money reached us but Dischub showed an error or timed out: staff credit the deposit by hand. */
  @Post('deposits/:id/approve')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async approve(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ note: z.string().trim().min(3).max(200) }), body);
    const r = await this.payments.approveManually(id);
    await this.audit.record({ adminId: admin.id, action: 'deposit.approve_manually', entity: 'payment', entityId: id, details: { note: v.note }, ip });
    return r;
  }

  /** Keys & integrations → Test connection for Dischub. */
  @Post('test')
  @HttpCode(200)
  @Roles('owner', 'admin')
  test() {
    return this.payments.testConnection();
  }

  @Get('withdrawals')
  withdrawals(@Query() query: Record<string, unknown>) {
    const q = parse(listQuery, query);
    const status = (['pending', 'paid', 'rejected'] as const).find((s) => s === q.status) ?? null;
    return this.payments.adminWithdrawals(status, q.page, q.pageSize);
  }

  @Post('withdrawals/:id/:decision')
  @Roles('owner', 'admin')
  async decide(@Param('id', ParseIntPipe) id: number, @Param('decision') decision: string, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    if (decision !== 'approve' && decision !== 'reject') return { error: 'Unknown action' };
    const { note, sentCents } = parse(decisionSchema.extend({ sentCents: z.number().int().min(1).max(100_000_000).optional() }), body ?? {});
    const w = await this.payments.decideWithdrawal(id, admin.id, decision, note || null, decision === 'approve' ? sentCents : undefined);
    await this.audit.record({ adminId: admin.id, action: `withdrawal.${decision}`, entity: 'withdrawal', entityId: id, details: { amountCents: w.amountCents, sentCents: w.sentCents ?? null, note: note ?? null }, ip });
    return { id: w.id, status: w.status, amountCents: w.amountCents, sentCents: w.sentCents ?? w.amountCents };
  }
}

@Module({
  imports: [AdminModule, AuthModule, WalletModule, AgentsModule, PromotionsModule],
  controllers: [PaymentsController, PlayerPaymentsController, AdminPaymentsController],
  providers: [PaymentsService, { provide: DISCHUB_FETCH, useValue: (...a: Parameters<typeof fetch>) => fetch(...a) }],
  exports: [PaymentsService],
})
export class PaymentsModule {}

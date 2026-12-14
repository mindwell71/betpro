import { Body, Controller, Get, HttpCode, Inject, Module, Param, ParseIntPipe, Post, Query, Req, UseGuards, type RawBodyRequest } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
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
import { PaymentsService } from './payments.service';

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
    const { note } = parse(decisionSchema, body ?? {});
    const w = await this.payments.decideWithdrawal(id, admin.id, decision, note || null);
    await this.audit.record({ adminId: admin.id, action: `withdrawal.${decision}`, entity: 'withdrawal', entityId: id, details: { amountCents: w.amountCents, note: note ?? null }, ip });
    return { id: w.id, status: w.status };
  }
}

@Module({
  imports: [AdminModule, AuthModule, WalletModule, AgentsModule, PromotionsModule],
  controllers: [PaymentsController, PlayerPaymentsController, AdminPaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}

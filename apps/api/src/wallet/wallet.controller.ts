import { formatUsd } from '@betpro/shared';
import { Body, Controller, Get, Inject, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { z } from 'zod';
import { eq, users, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { CommissionService } from '../agents/commission.service';
import { WalletService } from './wallet.service';

const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

@Controller({ path: 'wallet', version: '1' })
@UseGuards(PlayerGuard)
export class WalletController {
  constructor(@Inject(WalletService) private readonly wallet: WalletService) {}

  @Get()
  async balance(@CurrentPlayer() p: PlayerIdentity) {
    return { balanceCents: await this.wallet.balanceCents(p.id), bonusBalanceCents: await this.wallet.bonusBalanceCents(p.id), currency: 'USD' };
  }

  @Get('transactions')
  transactions(@CurrentPlayer() p: PlayerIdentity, @Query() query: Record<string, unknown>) {
    const q = parse(pageQuery, query);
    return this.wallet.history(p.id, q.page, q.pageSize);
  }
}

/**
 * Staff money tools until mobile-money/card payments are connected:
 * - deposit: cash a player handed in (counts as a deposit, incl. first-deposit agent commission)
 * - credit / debit: corrections. Every action needs a note and is audited.
 */
const adminMoneySchema = z.object({
  type: z.enum(['deposit', 'credit', 'debit']),
  amountUsd: z.number().positive().max(100_000).multipleOf(0.01),
  note: z.string().trim().min(3, 'Add a short note explaining this').max(200),
  /** Random id from the form so a double click can never post twice. */
  requestId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
});

@Controller('admin/players/:id/wallet')
@UseGuards(AdminGuard)
export class AdminWalletController {
  constructor(
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(CommissionService) private readonly commission: CommissionService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
  ) {}

  private async requirePlayer(id: number) {
    const [u] = await this.handle.db.select({ id: users.id, status: users.status }).from(users).where(eq(users.id, id));
    if (!u) throw new NotFoundException('Player not found');
    return u;
  }

  @Get()
  async get(@Param('id', ParseIntPipe) id: number, @Query() query: Record<string, unknown>) {
    await this.requirePlayer(id);
    const q = parse(pageQuery, query);
    return { balanceCents: await this.wallet.balanceCents(id), bonusBalanceCents: await this.wallet.bonusBalanceCents(id), history: await this.wallet.history(id, q.page, q.pageSize) };
  }

  @Post()
  @Roles('owner', 'admin')
  async post(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const player = await this.requirePlayer(id);
    const v = parse(adminMoneySchema, body);
    if (player.status !== 'active') throw new NotFoundException({ message: 'Only active, verified players can receive money', reason: 'player_not_active' });
    const amountCents = Math.round(v.amountUsd * 100);
    const playerAcc = await this.wallet.playerAccountId(id);
    const reference = `admin:${v.type}:${v.requestId}`;

    let firstDeposit = false;
    let duplicate = false;
    if (v.type === 'deposit') {
      const source = await this.wallet.systemAccountId('cash_in');
      firstDeposit = (await this.wallet.depositCount(id)) === 0;
      duplicate = (await this.wallet.transfer({ kind: 'deposit', reference, fromAccountId: source, toAccountId: playerAcc, amountCents, description: `Cash deposit: ${v.note}`, adminId: admin.id })).duplicate;
    } else {
      const adj = await this.wallet.systemAccountId('adjustments');
      duplicate = (
        await this.wallet.transfer({
          kind: 'adjustment',
          reference,
          fromAccountId: v.type === 'credit' ? adj : playerAcc,
          toAccountId: v.type === 'credit' ? playerAcc : adj,
          amountCents,
          description: `${v.type === 'credit' ? 'Credit' : 'Debit'}: ${v.note}`,
          adminId: admin.id,
        })
      ).duplicate;
    }

    if (!duplicate) {
      if (v.type === 'deposit') {
        await this.commission.onDeposit({ customerId: id, depositId: reference, amountCents, isFirstDeposit: firstDeposit });
        // Deposit promotions (resolved lazily: the promotions module depends on the wallet module).
        const { PromotionsService } = await import('../promotions/promotions.service');
        await this.moduleRef.get(PromotionsService, { strict: false }).onDeposit({ userId: id, depositRef: reference, amountCents, isFirstDeposit: firstDeposit });
      }
      if (v.type === 'deposit') {
        const { NotificationsService } = await import('../notifications/notifications.service');
        await this.moduleRef.get(NotificationsService, { strict: false }).notifyUser(id, 'deposit', 'Deposit received', `${formatUsd(amountCents)} has been added to your balance.`, '/wallet');
      }
      await this.audit.record({ adminId: admin.id, action: `wallet.${v.type}`, entity: 'player', entityId: id, details: { amountCents, note: v.note }, ip });
    }
    return { duplicate, balanceCents: await this.wallet.balanceCents(id) };
  }
}

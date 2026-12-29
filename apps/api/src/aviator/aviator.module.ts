import { Body, Controller, Get, Headers, HttpCode, Inject, Module, Param, Post, Put, Req, Res, UseGuards, type RawBodyRequest } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { AdminModule } from '../admin/admin.module';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { WalletModule } from '../wallet/wallet.module';
import { RewardsModule } from '../rewards/rewards.module';
import { AviatorService } from './aviator.service';

/**
 * Wallet endpoints our Aviator game calls (signed with X-Aviator-Timestamp / X-Aviator-Signature).
 * Not under /api/v1: maintenance mode and the geo lock never block wins and refunds.
 */
@Controller('aviator/wallet')
export class AviatorWalletController {
  constructor(@Inject(AviatorService) private readonly aviator: AviatorService) {}

  @Post(':op')
  async wallet(
    @Param('op') op: string,
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Res() reply: FastifyReply,
    @Headers('x-aviator-timestamp') ts: string | undefined,
    @Headers('x-aviator-signature') sig: string | undefined,
  ) {
    if (!this.aviator.verify('POST', req.url, req.rawBody, ts, sig)) return reply.status(401).send({ code: 'BAD_SIGNATURE' });
    try {
      const a = await this.aviator.walletCall(op, req.body);
      return reply.status(a.status).send(a.body);
    } catch {
      // No answer: the game treats it as unknown and repeats (or refunds) it.
      return reply.status(500).send({ code: 'TRY_AGAIN' });
    }
  }
}

@Controller({ path: 'aviator', version: '1' })
export class AviatorController {
  constructor(@Inject(AviatorService) private readonly aviator: AviatorService) {}

  /** For the lobby: whether it is on and its name. */
  @Get()
  info() {
    return this.aviator.info();
  }

  /** A one-time game address for the logged-in player (opened in a frame). */
  @Post('launch')
  @HttpCode(200)
  @UseGuards(PlayerGuard)
  launch(@CurrentPlayer() p: PlayerIdentity) {
    return this.aviator.launch(p.id);
  }
}

const money = z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(z.string().regex(/^\d{1,9}(\.\d{1,2})?$/, 'an amount like 10.00'));
const settingsBody = z
  .object({
    enabled: z.boolean(),
    display_name: z.string().trim().min(1).max(40),
    house_edge_percent: z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(z.string().regex(/^\d{1,2}(\.\d{1,2})?$/, 'a percentage like 3.00')),
    min_bet: money,
    max_bet: money,
    max_win: money,
    max_multiplier: money,
    round_stake_limit: money,
    betting_seconds: z.number().int().min(3).max(30),
    chat_enabled: z.boolean(),
  })
  .partial();

@Controller('admin/aviator')
@UseGuards(AdminGuard)
export class AdminAviatorController {
  constructor(
    @Inject(AviatorService) private readonly aviator: AviatorService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Settings, whether rounds are running, and takings today and over 7 days. */
  @Get()
  async overview() {
    const visible = await this.aviator.visible();
    if (!this.aviator.configured) return { configured: false, visible };
    const now = new Date();
    const day = new Date(now.getTime() - 86_400_000);
    const week = new Date(now.getTime() - 7 * 86_400_000);
    const [settings, status, last24h, last7d] = await Promise.all([this.aviator.settings(), this.aviator.status(), this.aviator.stats(day, now), this.aviator.stats(week, now)]);
    return { configured: true, visible, settings, status, last24h, last7d };
  }

  /** Show or hide the game on the website (Casino and the Aviator page). */
  @Put('visible')
  @Roles('owner', 'admin')
  async setVisible(@Body() raw: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ visible: z.boolean() }), raw);
    const r = await this.aviator.setVisible(v.visible, admin.id);
    await this.audit.record({ adminId: admin.id, action: v.visible ? 'aviator.shown' : 'aviator.hidden', entity: 'settings', entityId: 'aviator', details: {}, ip });
    return r;
  }

  @Put('settings')
  @Roles('owner', 'admin')
  async save(@Body() raw: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(settingsBody, raw);
    const before = await this.aviator.settings();
    const after = await this.aviator.saveSettings(v);
    await this.audit.record({ adminId: admin.id, action: 'aviator.settings', entity: 'settings', entityId: 'aviator', details: { before: { house_edge_percent: before.house_edge_percent, max_bet: before.max_bet, enabled: before.enabled }, changes: v }, ip });
    return after;
  }
}

@Module({
  imports: [AdminModule, AuthModule, WalletModule, RewardsModule],
  controllers: [AviatorWalletController, AviatorController, AdminAviatorController],
  providers: [AviatorService],
  exports: [AviatorService],
})
export class AviatorModule {}

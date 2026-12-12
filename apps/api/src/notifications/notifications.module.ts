import { BadRequestException, Body, Controller, Delete, Get, Global, HttpCode, Inject, Module, Param, ParseIntPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { NotificationsService } from './notifications.service';
import { SecretsService } from '../secrets/secrets.service';
import { createPushSender, isAllowedPushEndpoint, PUSH_SENDER } from './push';

const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(50).default(20);
/** Links inside the site only (no external or javascript: URLs). */
const sitePath = z
  .string()
  .trim()
  .max(200)
  .regex(/^\/(?!\/)[A-Za-z0-9\-._~/?=&%#]*$/, 'Use a page on the site, starting with / (for example /promotions)');

const subscriptionSchema = z.object({
  endpoint: z.string().max(1000).refine(isAllowedPushEndpoint, 'This browser’s push service is not supported'),
  keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{60,120}={0,2}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{16,40}={0,2}$/) }),
});

@Controller({ path: 'push', version: '1' })
export class PushController {
  constructor(@Inject(NotificationsService) private readonly n: NotificationsService) {}

  /** Public: whether push is set up, and the key browsers need to subscribe. */
  @Get('config')
  config() {
    return { enabled: this.n.pushEnabled, publicKey: this.n.pushPublicKey };
  }

  @Post('subscribe')
  @HttpCode(200)
  @UseGuards(PlayerGuard)
  async subscribe(@Body() body: unknown, @CurrentPlayer() p: PlayerIdentity, @Req() req: FastifyRequest) {
    if (!this.n.pushEnabled) throw new BadRequestException({ message: 'Notifications are not available yet', reason: 'push_disabled' });
    const v = parse(subscriptionSchema, body);
    await this.n.subscribe(p.id, { endpoint: v.endpoint, p256dh: v.keys.p256dh, auth: v.keys.auth, userAgent: req.headers['user-agent'] ?? null });
    return { ok: true, devices: await this.n.devices(p.id) };
  }

  @Post('unsubscribe')
  @HttpCode(200)
  @UseGuards(PlayerGuard)
  async unsubscribe(@Body() body: unknown, @CurrentPlayer() p: PlayerIdentity) {
    const { endpoint } = parse(z.object({ endpoint: z.string().max(1000) }), body);
    await this.n.unsubscribe(p.id, endpoint);
    return { ok: true };
  }
}

@Controller({ path: 'notifications', version: '1' })
@UseGuards(PlayerGuard)
export class PlayerNotificationsController {
  constructor(@Inject(NotificationsService) private readonly n: NotificationsService) {}

  @Get()
  list(@Query() q: Record<string, unknown>, @CurrentPlayer() p: PlayerIdentity) {
    const v = parse(z.object({ page, pageSize }), q);
    return this.n.list(p.id, v.page, v.pageSize);
  }

  @Get('unread')
  async unread(@CurrentPlayer() p: PlayerIdentity) {
    return { unread: await this.n.unreadCount(p.id) };
  }

  @Post('read')
  @HttpCode(200)
  async read(@CurrentPlayer() p: PlayerIdentity) {
    await this.n.markRead(p.id);
    return { ok: true };
  }
}

const broadcastSchema = z.object({
  title: z.string().trim().min(2).max(80),
  body: z.string().trim().min(2).max(500),
  url: sitePath.optional().or(z.literal('').transform(() => undefined)),
  push: z.boolean().default(true),
});

@Controller('admin/notifications')
@UseGuards(AdminGuard)
export class AdminNotificationsController {
  constructor(
    @Inject(NotificationsService) private readonly n: NotificationsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  list(@Query() q: Record<string, unknown>) {
    const v = parse(z.object({ page, pageSize }), q);
    return this.n.broadcasts(v.page, v.pageSize);
  }

  /** Send a message to every player: on their Notifications page and, if they allowed it, as a push. */
  @Post()
  @Roles('owner', 'admin')
  async broadcast(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(broadcastSchema, body);
    const { notification } = await this.n.create({ userId: null, kind: 'broadcast', title: v.title, body: v.body, url: v.url ?? null, push: v.push, adminId: admin.id });
    await this.audit.record({ adminId: admin.id, action: 'notification.broadcast', entity: 'notification', entityId: notification.id, details: { title: v.title, push: v.push }, ip });
    return { id: notification.id, pushing: notification.pushRequested };
  }

  @Delete(':id')
  @Roles('owner', 'admin')
  async remove(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const row = await this.n.deleteBroadcast(id);
    await this.audit.record({ adminId: admin.id, action: 'notification.delete', entity: 'notification', entityId: id, details: { title: row.title }, ip });
    return { ok: true };
  }
}

@Global()
@Module({
  imports: [AdminModule, AuthModule],
  controllers: [PushController, PlayerNotificationsController, AdminNotificationsController],
  providers: [{ provide: PUSH_SENDER, inject: [APP_CONFIG, SecretsService], useFactory: (c: AppConfig, keys: SecretsService) => createPushSender(c, keys) }, NotificationsService],
  exports: [NotificationsService, PUSH_SENDER],
})
export class NotificationsModule {}

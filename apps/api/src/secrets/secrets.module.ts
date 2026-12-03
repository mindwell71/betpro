import { BadRequestException, Body, Controller, Get, Global, HttpCode, Inject, Module, NotFoundException, Post, Put, UseGuards } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import webpush from 'web-push';
import { z } from 'zod';
import { eq, pushSubscriptions, users, type DbHandle } from '@betpro/db';
import { normalizePhone } from '@betpro/shared';
import { DB } from '../db/db.module';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { SMS_SENDER, type SmsSender } from '../sms/sms';
import { SecretsService } from './secrets.service';
import { APP_CONFIG, type AppConfig } from '../config';

const phoneBody = z.object({ phone: z.string().trim().min(4).max(40) });

/**
 * Keys & integrations in the admin panel. Everyone on the admin team can see what is set up
 * (never the secret values); only the owner can change keys.
 */
@Controller('admin/integrations')
@UseGuards(AdminGuard)
export class AdminIntegrationsController {
  constructor(
    @Inject(SecretsService) private readonly secrets: SecretsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private sms() {
    return this.moduleRef.get<SmsSender>(SMS_SENDER, { strict: false });
  }

  private async status() {
    const site = this.config.PUBLIC_SITE_URL?.replace(/\/$/, '') ?? null;
    const sms = this.sms() as SmsSender & { ready?: boolean };
    const { API_FOOTBALL_CLIENT } = await import('../sports-data/sports-sync.service');
    const af = this.moduleRef.get<{ current(): unknown }>(API_FOOTBALL_CLIENT, { strict: false });
    return {
      sports: { ready: Boolean(af.current()) },
      sms: { ready: sms.ready ?? sms.name !== 'log', provider: sms.name },
      push: { ready: Boolean(this.secrets.get('VAPID_PUBLIC_KEY') && this.secrets.get('VAPID_PRIVATE_KEY') && this.secrets.get('VAPID_SUBJECT')) },
      payments: {
        ready: Boolean(this.secrets.get('PAYNOW_INTEGRATION_ID') && this.secrets.get('PAYNOW_INTEGRATION_KEY') && this.secrets.get('PAYNOW_AUTH_EMAIL') && this.config.PUBLIC_SITE_URL),
        // Sent to Paynow with every payment; also safe to paste into Paynow's integration settings.
        resultUrl: site ? `${site}/api/v1/payments/paynow/result` : null,
        returnUrl: site ? `${site}/deposit` : null,
      },
    };
  }

  @Get()
  async get() {
    await this.secrets.refresh();
    return { keys: this.secrets.overview(), status: await this.status() };
  }

  /** Save keys. Empty or null removes the panel value (the environment value, if any, is used again). */
  @Put()
  @Roles('owner')
  async save(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { values } = parse(z.object({ values: z.record(z.string().max(500).nullable()) }), body);
    const vapidBefore = this.secrets.get('VAPID_PUBLIC_KEY');
    const r = await this.secrets.setMany(values, admin.id);
    // New push keys make existing browser subscriptions useless: forget them (players turn notifications on again).
    if (vapidBefore && this.secrets.get('VAPID_PUBLIC_KEY') !== vapidBefore) await this.handle.db.delete(pushSubscriptions);
    await this.audit.record({ adminId: admin.id, action: 'integrations.update', details: r, ip });
    return { ...r, keys: this.secrets.overview(), status: await this.status() };
  }

  /** Create push notification keys. Replacing existing keys needs `replace: true`. */
  @Post('push/generate')
  @HttpCode(200)
  @Roles('owner')
  async generate(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { replace, subject } = parse(z.object({ replace: z.boolean().default(false), subject: z.string().trim().max(200).optional() }), body ?? {});
    if (this.secrets.get('VAPID_PRIVATE_KEY') && !replace) {
      throw new BadRequestException({ message: 'Push keys already exist. Replacing them turns off notifications on every device until players turn them on again.', reason: 'keys_exist' });
    }
    const k = webpush.generateVAPIDKeys();
    const values: Record<string, string> = { VAPID_PUBLIC_KEY: k.publicKey, VAPID_PRIVATE_KEY: k.privateKey };
    if (subject) values.VAPID_SUBJECT = subject;
    else if (!this.secrets.get('VAPID_SUBJECT')) throw new BadRequestException({ message: 'Enter a contact first (mailto:you@yourdomain.com or https://yourdomain.com)', reason: 'no_subject' });
    const hadKeys = Boolean(this.secrets.get('VAPID_PUBLIC_KEY'));
    await this.secrets.setMany(values, admin.id);
    if (hadKeys) await this.handle.db.delete(pushSubscriptions);
    await this.audit.record({ adminId: admin.id, action: 'integrations.push_keys', details: { replaced: hadKeys }, ip });
    return { publicKey: k.publicKey, keys: this.secrets.overview(), status: await this.status() };
  }

  @Post('test/sports')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async testSports() {
    const { API_FOOTBALL_CLIENT } = await import('../sports-data/sports-sync.service');
    const { ApiFootballClient } = await import('../sports-data/api-football.client');
    const client = this.moduleRef.get<{ current(): InstanceType<typeof ApiFootballClient> | null }>(API_FOOTBALL_CLIENT, { strict: false }).current();
    if (!client) return { ok: false, message: 'Add the API-Football key first.' };
    try {
      return { ok: true, ...(await client.status()) };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'API-Football could not be reached' };
    }
  }

  @Post('test/sms')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async testSms(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const phone = normalizePhone(parse(phoneBody, body).phone, 'ZW');
    if (!phone) throw new BadRequestException({ message: 'Enter a valid phone number', reason: 'invalid_phone' });
    await this.audit.record({ adminId: admin.id, action: 'integrations.test_sms', details: { to: `${phone.e164.slice(0, 6)}…` }, ip });
    try {
      await this.sms().send(phone.e164, `${this.secrets.get('SMS_BRAND') ?? 'BetProStar'}: this is a test message from your admin panel. SMS is working.`);
      return { ok: true, provider: this.sms().name };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'The SMS could not be sent' };
    }
  }

  @Post('test/push')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async testPush(@Body() body: unknown) {
    const phone = normalizePhone(parse(phoneBody, body).phone, 'ZW');
    if (!phone) throw new BadRequestException({ message: 'Enter a valid phone number', reason: 'invalid_phone' });
    const [u] = await this.handle.db.select({ id: users.id }).from(users).where(eq(users.phone, phone.e164));
    if (!u) throw new NotFoundException({ message: 'No player has registered with this phone number', reason: 'no_player' });
    const { NotificationsService } = await import('../notifications/notifications.service');
    const n = this.moduleRef.get(NotificationsService, { strict: false });
    if (!n.pushEnabled) return { ok: false, message: 'Generate the push keys first.' };
    const r = await n.pushToUsers([u.id], { title: 'BetProStar test', body: 'Notifications are working on this device.', url: '/notifications', tag: 'test' });
    return r.sent > 0 ? { ok: true, devices: r.sent } : { ok: false, message: r.failed ? 'The device did not accept the notification.' : 'This player has not turned on notifications on any device yet.' };
  }

  @Post('test/payments')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async testPayments() {
    const { PaymentsService } = await import('../payments/payments.service');
    return this.moduleRef.get(PaymentsService, { strict: false }).testConnection();
  }
}

@Global()
@Module({
  imports: [AdminModule],
  controllers: [AdminIntegrationsController],
  providers: [SecretsService],
  exports: [SecretsService],
})
export class SecretsModule {}

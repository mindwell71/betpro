import { Body, Controller, Get, Inject, Injectable, Put, ServiceUnavailableException, UseGuards, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { z } from 'zod';
import { appSettings, eq, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';

const KEY = 'maintenance';
const CACHE_MS = process.env.NODE_ENV === 'test' ? 0 : 3_000;
export const DEFAULT_MAINTENANCE_MESSAGE = 'We are improving BetProStar. The site will be back shortly. Your balance and tickets are safe.';

export interface MaintenanceState {
  enabled: boolean;
  message: string;
  /** When staff expect the site back (shown to players only; it does not switch maintenance off). */
  endsAt: string | null;
  startedAt: string | null;
}

const OFF: MaintenanceState = { enabled: false, message: DEFAULT_MAINTENANCE_MESSAGE, endsAt: null, startedAt: null };

/**
 * Maintenance mode: while it is on, players see a "back soon" page and the player API answers 503.
 * The admin panel, payment provider callbacks and background jobs (settlement, payouts) keep working.
 * Read from the database with a short cache so every API process agrees within seconds.
 */
@Injectable()
export class MaintenanceModeService {
  private cache: { at: number; value: MaintenanceState } | null = null;

  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async state(): Promise<MaintenanceState> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const [row] = await this.handle.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY));
    const value = row ? { ...OFF, ...(row.value as Partial<MaintenanceState>) } : OFF;
    this.cache = { at: Date.now(), value };
    return value;
  }

  async set(input: { enabled: boolean; message: string | null; endsAt: string | null }, adminId: number): Promise<MaintenanceState> {
    const before = await this.state();
    const value: MaintenanceState = {
      enabled: input.enabled,
      message: input.message?.trim() || DEFAULT_MAINTENANCE_MESSAGE,
      endsAt: input.enabled ? input.endsAt : null,
      startedAt: input.enabled ? (before.enabled ? before.startedAt : new Date().toISOString()) : null,
    };
    await this.handle.db
      .insert(appSettings)
      .values({ key: KEY, value, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.cache = null;
    return value;
  }
}

/** Player API paths that keep working during maintenance. */
const OPEN_PATHS = [/^\/api\/v1\/site(\/|\?|$)/, /^\/api\/v1\/payments\/paynow\//, /^\/api\/v1\/health/];

/** Global guard: blocks the player API (/api/v1/…) while maintenance mode is on. Staff routes are never blocked. */
@Injectable()
export class MaintenanceGuard implements CanActivate {
  constructor(@Inject(MaintenanceModeService) private readonly maintenance: MaintenanceModeService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const url: string = ctx.switchToHttp().getRequest<{ url: string }>().url ?? '';
    if (!url.startsWith('/api/v1/') || OPEN_PATHS.some((re) => re.test(url))) return true;
    const m = await this.maintenance.state();
    if (!m.enabled) return true;
    throw new ServiceUnavailableException({ message: m.message, reason: 'maintenance', endsAt: m.endsAt });
  }
}

const body = z.object({
  enabled: z.boolean(),
  message: z.string().trim().max(500).nullable().optional(),
  endsAt: z.string().datetime({ offset: true }).nullable().optional(),
});

@Controller('admin/maintenance')
@UseGuards(AdminGuard)
export class AdminMaintenanceController {
  constructor(
    @Inject(MaintenanceModeService) private readonly maintenance: MaintenanceModeService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  get() {
    return this.maintenance.state();
  }

  @Put()
  @Roles('owner', 'admin')
  async set(@Body() raw: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(body, raw);
    const r = await this.maintenance.set({ enabled: v.enabled, message: v.message ?? null, endsAt: v.endsAt ?? null }, admin.id);
    await this.audit.record({ adminId: admin.id, action: v.enabled ? 'maintenance.on' : 'maintenance.off', entity: 'settings', entityId: 'maintenance', details: { message: r.message, endsAt: r.endsAt }, ip });
    return r;
  }
}

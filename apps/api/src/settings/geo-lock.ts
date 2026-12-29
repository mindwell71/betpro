import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { isIP } from 'node:net';
import { Body, Controller, ForbiddenException, Get, Inject, Injectable, Logger, Post, Put, UseGuards, type CanActivate, type ExecutionContext, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { Reader, type CountryResponse } from 'mmdb-lib';
import { z } from 'zod';
import { isIsoCountry } from '@betpro/shared';
import { appSettings, eq, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { parse } from '../common/validation';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';

const KEY = 'geo_lock';
const CACHE_MS = process.env.NODE_ENV === 'test' ? 0 : 5_000;
const DB_PATH = process.env.GEOIP_DB_PATH || '/tmp/betpro-geo/country.mmdb';
const MAX_AGE_MS = 30 * 86_400_000;

export interface GeoLockState {
  /** Off: BetProStar works everywhere. On: only the countries listed. */
  enabled: boolean;
  /** ISO 3166-1 alpha-2 codes, e.g. ["ZW"]. */
  countries: string[];
  /** Visitors whose country cannot be told (unknown address, database not loaded yet). */
  allowUnknown: boolean;
}

const OFF: GeoLockState = { enabled: false, countries: ['ZW'], allowUnknown: true };

/** Private, loopback and link-local addresses: our own servers, never a player's country. */
function isPrivate(ip: string): boolean {
  const v = ip.replace(/^::ffff:/, '');
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number) as [number, number];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0;
  }
  const l = v.toLowerCase();
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
}

/**
 * Which country a visitor is in (from their IP address), with the free DB-IP "IP to Country Lite"
 * database (CC BY 4.0, https://db-ip.com), downloaded at start and refreshed monthly.
 */
@Injectable()
export class GeoIpService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GeoIpService.name);
  private reader: Reader<CountryResponse> | null = null;
  private loadedAt: Date | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** Tests: decide the country without the database. */
  testLookup: ((ip: string) => string | null) | null = null;

  async onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    await this.load().catch(() => undefined);
    void this.refreshIfOld();
    this.timer = setInterval(() => void this.refreshIfOld(), 86_400_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  status() {
    return { loaded: Boolean(this.reader) || Boolean(this.testLookup), updatedAt: this.loadedAt?.toISOString() ?? null };
  }

  /** ISO country code for an address, or null when it cannot be told. */
  country(ip: string | undefined | null): string | null {
    if (!ip || isPrivate(ip)) return null;
    if (this.testLookup) return this.testLookup(ip);
    if (!this.reader) return null;
    try {
      return this.reader.get(ip.replace(/^::ffff:/, ''))?.country?.iso_code ?? null;
    } catch {
      return null;
    }
  }

  private async load() {
    const buf = await readFile(DB_PATH);
    this.reader = new Reader<CountryResponse>(buf);
    this.loadedAt = (await stat(DB_PATH)).mtime;
  }

  private async refreshIfOld() {
    const age = await stat(DB_PATH).then((s) => Date.now() - s.mtimeMs).catch(() => Infinity);
    if (age < MAX_AGE_MS && this.reader) return;
    await this.download().catch((e) => this.logger.warn(`Country database not updated: ${e instanceof Error ? e.message : e}`));
  }

  /** Downloads this month's database (or last month's, early in the month). */
  async download() {
    const now = new Date();
    for (const back of [0, 1]) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
      const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const res = await fetch(`https://download.db-ip.com/free/dbip-country-lite-${ym}.mmdb.gz`, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) continue;
      const raw = gunzipSync(Buffer.from(await res.arrayBuffer()));
      new Reader<CountryResponse>(raw); // throws if the file is not a valid database
      await mkdir(dirname(DB_PATH), { recursive: true });
      await writeFile(`${DB_PATH}.tmp`, raw);
      await rename(`${DB_PATH}.tmp`, DB_PATH);
      await this.load();
      this.logger.log(`Country database ${ym} loaded`);
      return;
    }
    throw new Error('download failed');
  }
}

/** The countries BetProStar works in (admin setting), read with a short cache. */
@Injectable()
export class GeoLockService {
  private cache: { at: number; value: GeoLockState } | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(GeoIpService) private readonly geoip: GeoIpService,
  ) {}

  async state(): Promise<GeoLockState> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const [row] = await this.handle.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY));
    const value = row ? { ...OFF, ...(row.value as Partial<GeoLockState>) } : OFF;
    this.cache = { at: Date.now(), value };
    return value;
  }

  async set(value: GeoLockState, adminId: number) {
    await this.handle.db
      .insert(appSettings)
      .values({ key: KEY, value, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.cache = null;
    return value;
  }

  /** Whether a visitor at this address may use BetProStar, and the country we saw. */
  async check(ip: string | undefined | null): Promise<{ allowed: boolean; country: string | null }> {
    const s = await this.state();
    const country = this.geoip.country(ip);
    if (!s.enabled) return { allowed: true, country };
    // Our own servers (private addresses) are never blocked.
    if (!ip || isPrivate(ip)) return { allowed: true, country: null };
    if (!country) return { allowed: s.allowUnknown, country };
    return { allowed: s.countries.includes(country), country };
  }
}

/** Player API paths that keep working everywhere (the site settings, to show the "not available" page). */
const OPEN_PATHS = [/^\/api\/v1\/site(\/|\?|$)/, /^\/api\/v1\/health/];

/** Global guard: refuses the player API (/api/v1/…) outside the countries the owner turned on. */
@Injectable()
export class GeoLockGuard implements CanActivate {
  constructor(@Inject(GeoLockService) private readonly geo: GeoLockService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const url = req.url ?? '';
    if (!url.startsWith('/api/v1/') || OPEN_PATHS.some((re) => re.test(url))) return true;
    const r = await this.geo.check(req.ip);
    if (r.allowed) return true;
    throw new ForbiddenException({ message: 'BetProStar is not available in your country.', reason: 'geo_blocked', country: r.country });
  }
}

const body = z.object({
  enabled: z.boolean(),
  countries: z.array(z.string().trim().toUpperCase().length(2)).max(300),
  allowUnknown: z.boolean(),
});

@Controller('admin/geo-lock')
@UseGuards(AdminGuard)
export class AdminGeoLockController {
  constructor(
    @Inject(GeoLockService) private readonly geo: GeoLockService,
    @Inject(GeoIpService) private readonly geoip: GeoIpService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async get(@ClientIp() ip: string) {
    return { ...(await this.geo.state()), database: this.geoip.status(), yourCountry: this.geoip.country(ip) };
  }

  @Put()
  @Roles('owner')
  async set(@Body() raw: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(body, raw);
    const countries = [...new Set(v.countries)].filter(isIsoCountry).sort();
    if (v.enabled && countries.length === 0) throw new ForbiddenException({ message: 'Turn on at least one country first', reason: 'no_countries' });
    const r = await this.geo.set({ enabled: v.enabled, countries, allowUnknown: v.allowUnknown }, admin.id);
    await this.audit.record({ adminId: admin.id, action: v.enabled ? 'geo_lock.on' : 'geo_lock.off', entity: 'settings', entityId: KEY, details: { countries, allowUnknown: v.allowUnknown }, ip });
    return r;
  }

  /** Downloads the country database again now. */
  @Post('refresh')
  @Roles('owner')
  async refresh() {
    await this.geoip.download();
    return this.geoip.status();
  }
}

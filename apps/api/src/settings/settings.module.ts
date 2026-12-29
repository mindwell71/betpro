import { BadRequestException, Body, Controller, Get, Global, Inject, Injectable, Logger, Module, Patch, Put, UseGuards, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { appSettings, inArray, sql, type DbHandle } from '@betpro/db';
import { BETTING_SETTING_KEYS, bettingSettingsSchema, DEFAULT_BETTING_RULES, renderRules, RULES_MAX_LENGTH, type BettingSettings } from '@betpro/shared';
import { DB } from '../db/db.module';
import { SecretsService } from '../secrets/secrets.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { APP_GUARD } from '@nestjs/core';
import { AdminMaintenanceController, MaintenanceGuard, MaintenanceModeService } from './maintenance-mode';
import { AdminGeoLockController, GeoIpService, GeoLockGuard, GeoLockService } from './geo-lock';

const RULES_KEY = 'bettingRules';
const WHATSAPP_KEY = 'whatsappGroupUrl';
/** A WhatsApp group invite link (https://chat.whatsapp.com/…). */
export const WHATSAPP_GROUP_URL = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{10,40}$/;

/**
 * The clean group link from what staff paste: links copied from WhatsApp often carry extra text
 * after the code (?s=cl&p=a…) or lack "https://". Returns null if it is not a group invite link.
 */
const TELEGRAM_KEY = 'telegramGroupUrl';
/** A Telegram group or channel link: https://t.me/name, https://t.me/+invite or https://t.me/joinchat/invite. */
export const TELEGRAM_GROUP_URL = /^https:\/\/t\.me\/(?:\+[A-Za-z0-9_-]{10,64}|joinchat\/[A-Za-z0-9_-]{10,64}|[A-Za-z][A-Za-z0-9_]{4,31})$/;

/** Accepts t.me / telegram.me links with or without https://, with extra text after them. */
export function cleanTelegramGroupUrl(input: string): string | null {
  const text = input.trim();
  const m = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(\+[A-Za-z0-9_-]{10,64}|joinchat\/[A-Za-z0-9_-]{10,64}|[A-Za-z][A-Za-z0-9_]{4,31})(?:[/?#].*)?$/i.exec(text);
  if (!m) return null;
  const url = `https://t.me/${m[1]}`;
  return TELEGRAM_GROUP_URL.test(url) ? url : null;
}

export function cleanWhatsappGroupUrl(input: string): string | null {
  const text = input.trim();
  const m = /^(?:https?:\/\/)?chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{10,40})(?:[/?#].*)?$/i.exec(text);
  return m ? `https://chat.whatsapp.com/${m[1]}` : null;
}
const REFRESH_MS = 15_000;

/**
 * Settings staff change in the admin panel. Values are cached in memory and re-read every
 * 15 seconds, so the API and the worker (separate processes) pick up a change quickly without
 * querying the database on every bet. Anything not set falls back to the environment defaults.
 */
@Injectable()
export class SettingsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Settings');
  private overrides: Partial<BettingSettings> = {};
  private rules: { text: string; updatedAt: string | null } = { text: DEFAULT_BETTING_RULES, updatedAt: null };
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit() {
    await this.refresh().catch((err) => this.logger.warn(`Could not load settings: ${err instanceof Error ? err.message : err}`));
    this.timer = setInterval(() => void this.refresh().catch(() => undefined), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Server defaults from the environment. */
  get defaults(): BettingSettings {
    const c = this.config;
    return {
      bettingEnabled: true,
      liveBettingEnabled: c.LIVE_BETTING_ENABLED,
      minStakeCents: c.BET_MIN_STAKE_CENTS,
      maxStakeCents: c.BET_MAX_STAKE_CENTS,
      maxPayoutCents: c.BET_MAX_PAYOUT_CENTS,
      maxSelections: c.BET_MAX_SELECTIONS,
      postponedVoidHours: c.POSTPONED_VOID_HOURS,
      postponedDeductionBp: 4000,
      liveBetDelaySeconds: c.LIVE_BET_DELAY_SECONDS,
      liveOddsMaxAgeSeconds: c.LIVE_ODDS_MAX_AGE_SECONDS,
      liveGoalLockSeconds: 60,
      liveCutoffMinute: 75,
      liveLateMarkets: [],
      liveLateCutoffMinute: 88,
      liveRedCardLockSeconds: 60,
      liveBigLeadGoals: 2,
      liveMinOddsMilli: 1150,
      cashoutEnabled: true,
      cashoutMarginBp: 1000,
      combinedEnabled: true,
      combinedMarginBp: 500,
      oneLossRefundEnabled: true,
      oneLossMinOddsMilli: 25_000,
      oneLossDivisorMilli: 25_000,
      oneLossMinStakeCents: 100,
      oneLossMaxRefundCents: 300,
      depositEcocash: true,
      depositOnemoney: true,
      depositInnbucks: true,
      depositCard: true,
      minDepositCents: 100,
      maxDepositCents: 100_000,
      zigDepositsEnabled: false,
      zigPerUsdMilli: 32_000,
      withdrawalsEnabled: true,
      withdrawalDays: [0, 1, 2, 3, 4, 5, 6],
      minWithdrawalCents: 100,
      maxWithdrawalCents: 50_000,
      withdrawalTurnoverBp: 5000,
      withdrawalFeeBp: 0,
      withdrawalForfeitsFreeBets: true,
      freeBetMaxSelections: 30,
      freeBetMinTotalOddsMilli: 1000,
      bonusBettingEnabled: true,
      bonusMinSelections: 3,
      bonusMaxSelections: 30,
      bonusMinSelectionOddsMilli: 1200,
      bonusMinTotalOddsMilli: 3000,
      bonusMaxWinCents: 10_000,
      bonusExpiryHours: 6,
      depositBonusWagering: 3,
      freeSpinsEnabled: true,
      freeSpinValueCents: 10,
      freeSpinMaxSpins: 100,
      freeSpinMaxWinCents: 5000,
      freeSpinExpiryDays: 3,
    };
  }

  /** Current betting settings (always complete). */
  get betting(): BettingSettings {
    const b = { ...this.defaults, ...this.overrides };
    // Live prices are refreshed every SYNC_LIVE_ODDS_SECONDS: a shorter maximum age would lock every live price between refreshes.
    const floor = this.config.SYNC_LIVE_ODDS_SECONDS + 15;
    return b.liveOddsMaxAgeSeconds < floor ? { ...b, liveOddsMaxAgeSeconds: floor } : b;
  }

  async refresh() {
    const rows = await this.handle.db.select().from(appSettings);
    const next: Partial<BettingSettings> = {};
    let rules: typeof this.rules = { text: DEFAULT_BETTING_RULES, updatedAt: null };
    let whatsapp: string | null = null;
    let telegram: string | null = null;
    for (const r of rows) {
      if (r.key === RULES_KEY && typeof r.value === 'string') rules = { text: r.value, updatedAt: r.updatedAt.toISOString() };
      else if (r.key === WHATSAPP_KEY && typeof r.value === 'string' && WHATSAPP_GROUP_URL.test(r.value)) whatsapp = r.value;
      else if (r.key === TELEGRAM_KEY && typeof r.value === 'string' && TELEGRAM_GROUP_URL.test(r.value)) telegram = r.value;
      else if ((BETTING_SETTING_KEYS as readonly string[]).includes(r.key)) (next as Record<string, unknown>)[r.key] = r.value;
    }
    // Ignore a stored combination that is no longer valid (e.g. env defaults changed since).
    this.overrides = bettingSettingsSchema.safeParse({ ...this.defaults, ...next }).success ? next : {};
    this.rules = rules;
    this.whatsappGroupUrl = whatsapp;
    this.telegramGroupUrl = telegram;
  }

  /** The Telegram group players can join (null = no button on the site). */
  telegramGroupUrl: string | null = null;

  async setTelegramGroupUrl(url: string | null, adminId: number) {
    if (url === null) await this.handle.db.delete(appSettings).where(inArray(appSettings.key, [TELEGRAM_KEY]));
    else
      await this.handle.db
        .insert(appSettings)
        .values({ key: TELEGRAM_KEY, value: url, updatedByAdminId: adminId })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: url, updatedByAdminId: adminId, updatedAt: new Date() } });
    await this.refresh();
    return { telegramGroupUrl: this.telegramGroupUrl };
  }

  /** The WhatsApp group players can join (null = no button on the site). */
  whatsappGroupUrl: string | null = null;

  async setWhatsappGroupUrl(url: string | null, adminId: number) {
    if (url === null) await this.handle.db.delete(appSettings).where(inArray(appSettings.key, [WHATSAPP_KEY]));
    else
      await this.handle.db
        .insert(appSettings)
        .values({ key: WHATSAPP_KEY, value: url, updatedByAdminId: adminId })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: url, updatedByAdminId: adminId, updatedAt: new Date() } });
    await this.refresh();
    return { whatsappGroupUrl: this.whatsappGroupUrl };
  }

  async updateBetting(changes: Partial<BettingSettings>, adminId: number): Promise<BettingSettings> {
    const merged = { ...this.betting, ...changes };
    const r = bettingSettingsSchema.safeParse(merged);
    if (!r.success) throw new BadRequestException({ message: r.error.issues[0]?.message ?? 'Invalid settings', reason: 'invalid_settings' });
    const entries = Object.entries(changes);
    if (entries.length) {
      await this.handle.db
        .insert(appSettings)
        .values(entries.map(([key, value]) => ({ key, value, updatedByAdminId: adminId })))
        .onConflictDoUpdate({ target: appSettings.key, set: { value: sql`excluded.value`, updatedByAdminId: adminId, updatedAt: new Date() } });
    }
    await this.refresh();
    return this.betting;
  }

  /** Back to the environment default for these keys. */
  async resetBetting(keys: string[]) {
    if (keys.length) await this.handle.db.delete(appSettings).where(inArray(appSettings.key, keys));
    await this.refresh();
    return this.betting;
  }

  rulesSource() {
    return { text: this.rules.text, isDefault: this.rules.updatedAt === null, updatedAt: this.rules.updatedAt };
  }

  /** Rules as players read them, with placeholders filled in. */
  renderedRules() {
    return { text: renderRules(this.rules.text, this.betting), updatedAt: this.rules.updatedAt };
  }

  async setRules(text: string | null, adminId: number) {
    if (text === null) await this.handle.db.delete(appSettings).where(inArray(appSettings.key, [RULES_KEY]));
    else
      await this.handle.db
        .insert(appSettings)
        .values({ key: RULES_KEY, value: text, updatedByAdminId: adminId })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: text, updatedByAdminId: adminId, updatedAt: new Date() } });
    await this.refresh();
    return this.rulesSource();
  }
}

/** Public site settings shown to everyone (the WhatsApp group button). */
@Controller({ path: 'site', version: '1' })
export class PublicSiteController {
  constructor(
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(SecretsService) private readonly secrets: SecretsService,
    @Inject(MaintenanceModeService) private readonly maintenance: MaintenanceModeService,
    @Inject(GeoLockService) private readonly geo: GeoLockService,
  ) {}

  @Get()
  async site(@ClientIp() ip: string) {
    const m = await this.maintenance.state();
    const g = await this.geo.check(ip);
    return {
      maintenance: m.enabled ? { message: m.message, endsAt: m.endsAt } : null,
      // Outside the countries BetProStar works in: the site shows "not available in your country".
      geoBlocked: g.allowed ? null : { country: g.country },
      whatsappGroupUrl: this.settings.whatsappGroupUrl,
      telegramGroupUrl: this.settings.telegramGroupUrl,
      // The AI assistant answers in the support chat (players are told so).
      supportAssistant: this.secrets.get('GEMINI_SUPPORT') === 'on' && Boolean(this.secrets.get('GEMINI_API_KEY')),
    };
  }
}

@Controller({ path: 'rules', version: '1' })
export class PublicRulesController {
  constructor(@Inject(SettingsService) private readonly settings: SettingsService) {}

  @Get()
  rules() {
    return this.settings.renderedRules();
  }
}

const usd = z.number().positive().max(10_000_000).multipleOf(0.01);
const bettingPatch = z
  .object({
    bettingEnabled: z.boolean(),
    liveBettingEnabled: z.boolean(),
    minStakeUsd: usd,
    maxStakeUsd: usd,
    maxPayoutUsd: usd,
    maxSelections: z.number().int(),
    postponedVoidHours: z.number(),
    postponedDeductionPercent: z.number().min(0).max(90).multipleOf(0.01),
    liveBetDelaySeconds: z.number(),
    liveOddsMaxAgeSeconds: z.number().int(),
    liveGoalLockSeconds: z.number().int(),
    liveCutoffMinute: z.number().int(),
    liveLateMarkets: z.array(z.string()).max(20),
    liveLateCutoffMinute: z.number().int(),
    liveRedCardLockSeconds: z.number().int(),
    liveBigLeadGoals: z.number().int(),
    liveMinOdds: z.number().min(1).max(3).multipleOf(0.01),
    cashoutEnabled: z.boolean(),
    cashoutPercent: z.number().min(0).max(50).multipleOf(0.01),
    combinedEnabled: z.boolean(),
    combinedMarginPercent: z.number().min(0).max(50).multipleOf(0.01),
    oneLossRefundEnabled: z.boolean(),
    oneLossMinOdds: z.number().min(2).max(10_000).multipleOf(0.01),
    oneLossDivisor: z.number().min(1).max(10_000).multipleOf(0.001),
    oneLossMinStakeUsd: z.number().min(0).max(100_000).multipleOf(0.01),
    oneLossMaxRefundUsd: z.number().min(0).max(1_000_000).multipleOf(0.01),
    depositEcocash: z.boolean(),
    depositOnemoney: z.boolean(),
    depositInnbucks: z.boolean(),
    depositCard: z.boolean(),
    minDepositUsd: usd,
    maxDepositUsd: usd,
    zigDepositsEnabled: z.boolean(),
    zigPerUsd: z.number().min(0.001).max(100_000).multipleOf(0.001),
    withdrawalsEnabled: z.boolean(),
    withdrawalDays: z.array(z.number().int().min(0).max(6)).min(1, 'Choose at least one withdrawal day').max(7),
    minWithdrawalUsd: usd,
    maxWithdrawalUsd: usd,
    withdrawalTurnoverPercent: z.number().min(0).max(1000).multipleOf(0.01),
    withdrawalFeePercent: z.number().min(0).max(90).multipleOf(0.01),
    withdrawalForfeitsFreeBets: z.boolean(),
    freeBetMaxSelections: z.number().int(),
    freeBetMinTotalOdds: z.number().min(1).max(100_000).multipleOf(0.01),
    bonusBettingEnabled: z.boolean(),
    bonusMinSelections: z.number().int(),
    bonusMaxSelections: z.number().int(),
    bonusMinSelectionOdds: z.number().min(1).max(1000).multipleOf(0.01),
    bonusMinTotalOdds: z.number().min(1).max(100_000).multipleOf(0.01),
    bonusMaxWinUsd: z.number().min(0).max(1_000_000).multipleOf(0.01),
    bonusExpiryHours: z.number().int(),
    depositBonusWagering: z.number().int(),
    freeSpinsEnabled: z.boolean(),
    freeSpinValueUsd: usd,
    freeSpinMaxSpins: z.number().int(),
    freeSpinMaxWinUsd: z.number().min(0).max(1_000_000).multipleOf(0.01),
    freeSpinExpiryDays: z.number().int(),
    reset: z.array(z.enum(BETTING_SETTING_KEYS)).max(BETTING_SETTING_KEYS.length),
  })
  .partial()
  .strict();

@Controller('admin/settings')
@UseGuards(AdminGuard)
export class AdminSettingsController {
  constructor(
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async get() {
    await this.settings.refresh();
    return { betting: this.settings.betting, defaults: this.settings.defaults, rules: this.settings.rulesSource(), defaultRules: DEFAULT_BETTING_RULES, whatsappGroupUrl: this.settings.whatsappGroupUrl, telegramGroupUrl: this.settings.telegramGroupUrl };
  }

  /** The WhatsApp group link behind the "WhatsApp group" button (null removes the button). */
  @Put('whatsapp')
  @Roles('owner', 'admin')
  async whatsapp(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { url } = parse(
      z.object({
        url: z
          .string()
          .max(500)
          .transform((v, ctx) => {
            const clean = cleanWhatsappGroupUrl(v);
            if (!clean) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Paste a WhatsApp group invite link: https://chat.whatsapp.com/…' });
            return clean ?? '';
          })
          .nullable(),
      }),
      body,
    );
    const r = await this.settings.setWhatsappGroupUrl(url, admin.id);
    await this.audit.record({ adminId: admin.id, action: url === null ? 'settings.whatsapp_removed' : 'settings.whatsapp', details: { url }, ip });
    return r;
  }

  /** The Telegram group link behind the "Telegram group" button (null removes the button). */
  @Put('telegram')
  @Roles('owner', 'admin')
  async telegram(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { url } = parse(
      z.object({
        url: z
          .string()
          .max(500)
          .transform((v, ctx) => {
            const clean = cleanTelegramGroupUrl(v);
            if (!clean) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Paste a Telegram group link: https://t.me/…' });
            return clean ?? '';
          })
          .nullable(),
      }),
      body,
    );
    const r = await this.settings.setTelegramGroupUrl(url, admin.id);
    await this.audit.record({ adminId: admin.id, action: url === null ? 'settings.telegram_removed' : 'settings.telegram', details: { url }, ip });
    return r;
  }

  @Patch('betting')
  @Roles('owner', 'admin')
  async update(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(bettingPatch, body);
    const before = this.settings.betting;
    const changes: Partial<BettingSettings> = {};
    const cents = (n: number) => Math.round(n * 100);
    if (v.bettingEnabled !== undefined) changes.bettingEnabled = v.bettingEnabled;
    if (v.liveBettingEnabled !== undefined) changes.liveBettingEnabled = v.liveBettingEnabled;
    if (v.minStakeUsd !== undefined) changes.minStakeCents = cents(v.minStakeUsd);
    if (v.maxStakeUsd !== undefined) changes.maxStakeCents = cents(v.maxStakeUsd);
    if (v.maxPayoutUsd !== undefined) changes.maxPayoutCents = cents(v.maxPayoutUsd);
    if (v.maxSelections !== undefined) changes.maxSelections = v.maxSelections;
    if (v.postponedVoidHours !== undefined) changes.postponedVoidHours = v.postponedVoidHours;
    if (v.liveBetDelaySeconds !== undefined) changes.liveBetDelaySeconds = v.liveBetDelaySeconds;
    if (v.liveOddsMaxAgeSeconds !== undefined) changes.liveOddsMaxAgeSeconds = v.liveOddsMaxAgeSeconds;
    if (v.liveGoalLockSeconds !== undefined) changes.liveGoalLockSeconds = v.liveGoalLockSeconds;
    if (v.liveCutoffMinute !== undefined) changes.liveCutoffMinute = v.liveCutoffMinute;
    if (v.liveLateMarkets !== undefined) changes.liveLateMarkets = [...new Set(v.liveLateMarkets)] as BettingSettings['liveLateMarkets'];
    if (v.liveLateCutoffMinute !== undefined) changes.liveLateCutoffMinute = v.liveLateCutoffMinute;
    if (v.liveRedCardLockSeconds !== undefined) changes.liveRedCardLockSeconds = v.liveRedCardLockSeconds;
    if (v.liveBigLeadGoals !== undefined) changes.liveBigLeadGoals = v.liveBigLeadGoals;
    if (v.liveMinOdds !== undefined) changes.liveMinOddsMilli = Math.round(v.liveMinOdds * 1000);
    if (v.cashoutEnabled !== undefined) changes.cashoutEnabled = v.cashoutEnabled;
    if (v.cashoutPercent !== undefined) changes.cashoutMarginBp = Math.round(v.cashoutPercent * 100);
    if (v.postponedDeductionPercent !== undefined) changes.postponedDeductionBp = Math.round(v.postponedDeductionPercent * 100);
    if (v.combinedEnabled !== undefined) changes.combinedEnabled = v.combinedEnabled;
    if (v.combinedMarginPercent !== undefined) changes.combinedMarginBp = Math.round(v.combinedMarginPercent * 100);
    if (v.oneLossRefundEnabled !== undefined) changes.oneLossRefundEnabled = v.oneLossRefundEnabled;
    if (v.oneLossMinOdds !== undefined) changes.oneLossMinOddsMilli = Math.round(v.oneLossMinOdds * 1000);
    if (v.oneLossDivisor !== undefined) changes.oneLossDivisorMilli = Math.round(v.oneLossDivisor * 1000);
    if (v.oneLossMinStakeUsd !== undefined) changes.oneLossMinStakeCents = cents(v.oneLossMinStakeUsd);
    if (v.oneLossMaxRefundUsd !== undefined) changes.oneLossMaxRefundCents = cents(v.oneLossMaxRefundUsd);
    for (const k of ['depositEcocash', 'depositOnemoney', 'depositInnbucks', 'depositCard', 'withdrawalsEnabled', 'zigDepositsEnabled'] as const) if (v[k] !== undefined) changes[k] = v[k];
    if (v.minDepositUsd !== undefined) changes.minDepositCents = cents(v.minDepositUsd);
    if (v.maxDepositUsd !== undefined) changes.maxDepositCents = cents(v.maxDepositUsd);
    if (v.zigPerUsd !== undefined) changes.zigPerUsdMilli = Math.round(v.zigPerUsd * 1000);
    if (v.withdrawalDays !== undefined) changes.withdrawalDays = [...new Set(v.withdrawalDays)].sort((a, b) => a - b);
    if (v.minWithdrawalUsd !== undefined) changes.minWithdrawalCents = cents(v.minWithdrawalUsd);
    if (v.maxWithdrawalUsd !== undefined) changes.maxWithdrawalCents = cents(v.maxWithdrawalUsd);
    if (v.withdrawalTurnoverPercent !== undefined) changes.withdrawalTurnoverBp = Math.round(v.withdrawalTurnoverPercent * 100);
    // Withdrawals never have a fee: an old saved fee is ignored and reset.
    if (v.withdrawalFeePercent !== undefined) changes.withdrawalFeeBp = 0;
    if (v.withdrawalForfeitsFreeBets !== undefined) changes.withdrawalForfeitsFreeBets = true; // always on
    if (v.freeBetMinTotalOdds !== undefined) changes.freeBetMinTotalOddsMilli = Math.round(v.freeBetMinTotalOdds * 1000);
    for (const k of ['freeBetMaxSelections', 'bonusBettingEnabled', 'freeSpinsEnabled', 'bonusMinSelections', 'bonusMaxSelections', 'bonusExpiryHours', 'depositBonusWagering', 'freeSpinMaxSpins', 'freeSpinExpiryDays'] as const) if (v[k] !== undefined) (changes as Record<string, unknown>)[k] = v[k];
    if (v.bonusMinSelectionOdds !== undefined) changes.bonusMinSelectionOddsMilli = Math.round(v.bonusMinSelectionOdds * 1000);
    if (v.bonusMinTotalOdds !== undefined) changes.bonusMinTotalOddsMilli = Math.round(v.bonusMinTotalOdds * 1000);
    if (v.bonusMaxWinUsd !== undefined) changes.bonusMaxWinCents = cents(v.bonusMaxWinUsd);
    if (v.freeSpinValueUsd !== undefined) changes.freeSpinValueCents = cents(v.freeSpinValueUsd);
    if (v.freeSpinMaxWinUsd !== undefined) changes.freeSpinMaxWinCents = cents(v.freeSpinMaxWinUsd);
    if (v.reset?.length) await this.settings.resetBetting(v.reset);
    const after = await this.settings.updateBetting(changes, admin.id);
    const diff = Object.fromEntries(
      (Object.keys(after) as (keyof BettingSettings)[]).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k])).map((k) => [k, { from: before[k], to: after[k] }]),
    );
    if (Object.keys(diff).length) await this.audit.record({ adminId: admin.id, action: 'settings.betting', details: diff, ip });
    return { betting: after, defaults: this.settings.defaults };
  }

  @Put('rules')
  @Roles('owner', 'admin')
  async rules(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { text } = parse(z.object({ text: z.string().trim().min(20, 'The rules are too short').max(RULES_MAX_LENGTH).nullable() }), body);
    const r = await this.settings.setRules(text, admin.id);
    await this.audit.record({ adminId: admin.id, action: text === null ? 'settings.rules_reset' : 'settings.rules', details: { length: text?.length ?? 0 }, ip });
    return r;
  }
}

@Global()
@Module({
  imports: [AdminModule],
  controllers: [PublicRulesController, PublicSiteController, AdminSettingsController, AdminMaintenanceController, AdminGeoLockController],
  providers: [SettingsService, MaintenanceModeService, GeoIpService, GeoLockService, { provide: APP_GUARD, useClass: MaintenanceGuard }, { provide: APP_GUARD, useClass: GeoLockGuard }],
  exports: [SettingsService, MaintenanceModeService, GeoIpService, GeoLockService],
})
export class SettingsModule {}

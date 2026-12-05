import { BadRequestException, Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { appSecrets, inArray, sql, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';

export type SecretGroup = 'sports' | 'sms' | 'push' | 'payments';

export interface SecretDef {
  name: string;
  group: SecretGroup;
  label: string;
  /** Secret values are never shown again after saving (only the last characters). */
  secret: boolean;
  help?: string;
  pattern?: RegExp;
  patternMessage?: string;
  options?: { value: string; label: string }[];
  /** Shown only when another field has one of these values. */
  showWhen?: { name: string; values: string[] };
}

/** Every key the owner can set in the admin panel. */
export const SECRETS: SecretDef[] = [
  {
    name: 'API_FOOTBALL_KEY',
    group: 'sports',
    label: 'API-Football key',
    secret: true,
    help: 'dashboard.api-football.com → Account → API key',
    pattern: /^[A-Za-z0-9]{20,64}$/,
    patternMessage: 'An API-Football key is 20 to 64 letters and numbers',
  },
  {
    name: 'SMS_PROVIDER',
    group: 'sms',
    label: 'SMS provider',
    secret: false,
    options: [
      { value: 'smspop', label: 'SMSPoP (Zimbabwe: Econet and NetOne)' },
      { value: 'africastalking', label: "Africa's Talking" },
      { value: 'twilio', label: 'Twilio' },
      { value: 'beem', label: 'Beem Africa' },
    ],
  },
  { name: 'SMS_BRAND', group: 'sms', label: 'Name in SMS messages', secret: false, help: 'e.g. BetProStar', pattern: /^[\p{L}\p{N} .&'-]{1,20}$/u, patternMessage: 'Up to 20 letters, numbers and spaces' },
  { name: 'AT_USERNAME', group: 'sms', label: "Africa's Talking username", secret: false, help: 'Your app username (not your email)', pattern: /^[A-Za-z0-9_.-]{1,60}$/, patternMessage: 'Letters, numbers, dots, dashes or underscores', showWhen: { name: 'SMS_PROVIDER', values: ['africastalking'] } },
  { name: 'AT_API_KEY', group: 'sms', label: "Africa's Talking API key", secret: true, help: 'Settings → API Key (new keys start with atsk_)', pattern: /^[A-Za-z0-9_-]{20,200}$/, patternMessage: 'This does not look like an API key', showWhen: { name: 'SMS_PROVIDER', values: ['africastalking'] } },
  { name: 'AT_SENDER_ID', group: 'sms', label: 'Sender ID (optional)', secret: false, help: 'An approved sender name or short code', pattern: /^([A-Za-z0-9 ]{1,11}|\d{3,15})$/, patternMessage: 'Up to 11 letters/numbers, or a short code', showWhen: { name: 'SMS_PROVIDER', values: ['africastalking'] } },
  {
    name: 'AT_SANDBOX',
    group: 'sms',
    label: 'Sandbox mode',
    secret: false,
    options: [
      { value: 'false', label: 'Off (real SMS)' },
      { value: 'true', label: 'On (testing only)' },
    ],
    showWhen: { name: 'SMS_PROVIDER', values: ['africastalking'] },
  },
  { name: 'TWILIO_ACCOUNT_SID', group: 'sms', label: 'Twilio Account SID', secret: false, pattern: /^AC[0-9a-f]{32}$/, patternMessage: 'Starts with AC followed by 32 characters', showWhen: { name: 'SMS_PROVIDER', values: ['twilio'] } },
  { name: 'TWILIO_AUTH_TOKEN', group: 'sms', label: 'Twilio Auth Token', secret: true, pattern: /^[0-9a-f]{32}$/, patternMessage: 'A 32-character token', showWhen: { name: 'SMS_PROVIDER', values: ['twilio'] } },
  { name: 'TWILIO_FROM', group: 'sms', label: 'Twilio sender', secret: false, help: 'A Twilio number (+1...) or Messaging Service SID (MG...)', pattern: /^(\+\d{6,15}|MG[0-9a-f]{32})$/, patternMessage: 'A phone number in +format or an MG... SID', showWhen: { name: 'SMS_PROVIDER', values: ['twilio'] } },
  { name: 'SMSPOP_API_TOKEN', group: 'sms', label: 'SMSPoP API token', secret: true, help: 'SMSPoP dashboard → API Tokens → Generate New Token (shown once)', pattern: /^\S{16,300}$/, patternMessage: 'This does not look like an API token', showWhen: { name: 'SMS_PROVIDER', values: ['smspop'] } },
  { name: 'SMSPOP_SENDER_ID', group: 'sms', label: 'SMSPoP sender ID', secret: false, help: 'Your approved sender ID, 3-11 letters and numbers, no spaces (e.g. BETPROSTAR). Approved separately by Econet and NetOne.', pattern: /^[A-Za-z0-9]{3,11}$/, patternMessage: '3 to 11 letters and numbers, no spaces', showWhen: { name: 'SMS_PROVIDER', values: ['smspop'] } },
  { name: 'BEEM_SENDER_ID', group: 'sms', label: 'Beem sender ID', secret: false, help: 'Your approved sender name in Beem (up to 11 letters/numbers). The default INFO no longer works.', pattern: /^[A-Za-z0-9 ]{1,11}$/, patternMessage: 'Up to 11 letters, numbers and spaces', showWhen: { name: 'SMS_PROVIDER', values: ['beem'] } },
  { name: 'BEEM_USERNAME', group: 'sms', label: 'Beem Multicountry username', secret: false, help: 'For Zimbabwe and other international numbers: the username Beem gives you for Multicountry SMS. Fill this pair OR the API key pair below.', pattern: /^[A-Za-z0-9_.@-]{1,80}$/, patternMessage: 'Letters, numbers, dots, dashes, @ or underscores', showWhen: { name: 'SMS_PROVIDER', values: ['beem'] } },
  { name: 'BEEM_PASSWORD', group: 'sms', label: 'Beem Multicountry password', secret: true, pattern: /^\S{1,128}$/, patternMessage: 'No spaces', showWhen: { name: 'SMS_PROVIDER', values: ['beem'] } },
  { name: 'BEEM_API_KEY', group: 'sms', label: 'Beem API key (local SMS)', secret: false, help: 'Beem dashboard → SMS → API Setup. Only needed if you do not use Multicountry.', pattern: /^[A-Za-z0-9_-]{8,128}$/, patternMessage: 'This does not look like an API key', showWhen: { name: 'SMS_PROVIDER', values: ['beem'] } },
  { name: 'BEEM_SECRET_KEY', group: 'sms', label: 'Beem secret key (local SMS)', secret: true, help: 'Shown only once when you generate the key in Beem.', pattern: /^[A-Za-z0-9_=+/-]{8,256}$/, patternMessage: 'This does not look like a secret key', showWhen: { name: 'SMS_PROVIDER', values: ['beem'] } },
  { name: 'VAPID_SUBJECT', group: 'push', label: 'Contact for push services', secret: false, help: 'mailto:you@yourdomain.com or https://yourdomain.com', pattern: /^(mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/\S+)$/, patternMessage: 'Use mailto:you@domain.com or https://...' },
  { name: 'VAPID_PUBLIC_KEY', group: 'push', label: 'Public key', secret: false, pattern: /^[A-Za-z0-9_-]{80,100}$/, patternMessage: 'Use the Generate button' },
  { name: 'VAPID_PRIVATE_KEY', group: 'push', label: 'Private key', secret: true, pattern: /^[A-Za-z0-9_-]{40,50}$/, patternMessage: 'Use the Generate button' },
  { name: 'PAYNOW_INTEGRATION_ID', group: 'payments', label: 'Paynow Integration ID', secret: false, help: 'Paynow → Settings → 3rd Party Integrations (use your USD integration)', pattern: /^\d{3,10}$/, patternMessage: 'The Integration ID is a number, e.g. 12345' },
  { name: 'PAYNOW_INTEGRATION_KEY', group: 'payments', label: 'Paynow Integration Key', secret: true, help: 'Shown once when you create the integration (sent to your email)', pattern: /^[A-Za-z0-9-]{16,64}$/, patternMessage: 'This does not look like a Paynow integration key' },
  { name: 'PAYNOW_AUTH_EMAIL', group: 'payments', label: 'Paynow merchant email', secret: false, help: 'The email of your Paynow account (needed for mobile money payments)', pattern: /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}$/, patternMessage: 'Enter an email address' },
];
const BY_NAME = new Map(SECRETS.map((s) => [s.name, s]));
const REFRESH_MS = 15_000;

/**
 * Keys for outside services, entered by the owner in the admin panel and stored encrypted.
 * A value set in the panel wins; otherwise the environment value (if any) is used, so older
 * .env.production files keep working. Values are cached and re-read every 15 seconds, so the
 * API and the worker pick up a change without a restart.
 */
@Injectable()
export class SecretsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Secrets');
  private readonly key: Buffer;
  private values = new Map<string, { value: string; hint: string | null; updatedAt: Date }>();
  private unreadable = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  /** Increases whenever any value changes, so users of the keys can rebuild their clients. */
  version = 0;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.key = Buffer.from(hkdfSync('sha256', config.AUTH_SECRET, 'betpro-app-secrets', 'aes-256-gcm v1', 32));
  }

  async onModuleInit() {
    await this.refresh().catch((err) => this.logger.warn(`Could not load keys: ${err instanceof Error ? err.message : err}`));
    this.timer = setInterval(() => void this.refresh().catch(() => undefined), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
  }

  decrypt(stored: string): string | null {
    const [v, iv, tag, ct] = stored.split('.');
    if (v !== 'v1' || !iv || !tag || ct === undefined) return null;
    try {
      const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
      d.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  async refresh() {
    const rows = await this.handle.db.select().from(appSecrets);
    const next = new Map<string, { value: string; hint: string | null; updatedAt: Date }>();
    const unreadable = new Set<string>();
    for (const r of rows) {
      const value = this.decrypt(r.ciphertext);
      if (value === null) unreadable.add(r.name);
      else next.set(r.name, { value, hint: r.hint, updatedAt: r.updatedAt });
    }
    if (unreadable.size && unreadable.size !== this.unreadable.size) {
      this.logger.warn(`Stored keys could not be decrypted (was AUTH_SECRET changed?): ${[...unreadable].join(', ')}. Enter them again in the admin panel.`);
    }
    const changed = next.size !== this.values.size || [...next].some(([k, v]) => this.values.get(k)?.value !== v.value);
    this.values = next;
    this.unreadable = unreadable;
    if (changed) this.version++;
  }

  /** The value in use: from the admin panel, else from the environment. */
  get(name: string): string | undefined {
    const panel = this.values.get(name)?.value;
    if (panel !== undefined && panel !== '') return panel;
    const env = (this.config as unknown as Record<string, unknown>)[name];
    if (env === undefined || env === null || env === '') return undefined;
    return typeof env === 'boolean' ? String(env) : String(env);
  }

  source(name: string): 'panel' | 'env' | 'none' {
    if (this.values.get(name)?.value) return 'panel';
    return this.get(name) !== undefined ? 'env' : 'none';
  }

  validate(name: string, value: string): string | null {
    const def = BY_NAME.get(name);
    if (!def) return `Unknown key ${name}`;
    if (def.options && !def.options.some((o) => o.value === value)) return `${def.label}: choose one of the options`;
    if (def.pattern && !def.pattern.test(value)) return `${def.label}: ${def.patternMessage ?? 'invalid value'}`;
    return null;
  }

  /** Save values (null = remove the panel value, falling back to the environment). */
  async setMany(values: Record<string, string | null>, adminId: number) {
    const entries = Object.entries(values).map(([k, v]) => [k, v === null ? null : v.trim()] as const);
    for (const [name, value] of entries) {
      if (!BY_NAME.has(name)) throw new BadRequestException({ message: `Unknown key ${name}`, reason: 'unknown_key' });
      if (value !== null && value !== '') {
        const problem = this.validate(name, value);
        if (problem) throw new BadRequestException({ message: problem, reason: 'invalid_key', field: name });
      }
    }
    const remove = entries.filter(([, v]) => v === null || v === '').map(([k]) => k);
    const save = entries.filter(([, v]) => v !== null && v !== '') as [string, string][];
    if (remove.length) await this.handle.db.delete(appSecrets).where(inArray(appSecrets.name, remove));
    if (save.length) {
      await this.handle.db
        .insert(appSecrets)
        .values(save.map(([name, value]) => ({ name, ciphertext: this.encrypt(value), hint: BY_NAME.get(name)!.secret ? value.slice(-4) : null, updatedByAdminId: adminId })))
        .onConflictDoUpdate({ target: appSecrets.name, set: { ciphertext: sql`excluded.ciphertext`, hint: sql`excluded.hint`, updatedByAdminId: adminId, updatedAt: new Date() } });
    }
    await this.refresh();
    return { saved: save.map(([k]) => k), removed: remove };
  }

  /** For the admin page: never includes secret values, only whether they are set and their last characters. */
  overview() {
    return SECRETS.map((d) => {
      const src = this.source(d.name);
      const value = this.get(d.name);
      const panel = this.values.get(d.name);
      return {
        name: d.name,
        group: d.group,
        label: d.label,
        secret: d.secret,
        help: d.help ?? null,
        options: d.options ?? null,
        showWhen: d.showWhen ?? null,
        source: src,
        set: value !== undefined,
        unreadable: this.unreadable.has(d.name),
        value: d.secret ? null : (value ?? null),
        hint: d.secret && value ? `…${(panel?.hint ?? value.slice(-4)).slice(-4)}` : null,
        updatedAt: panel?.updatedAt.toISOString() ?? null,
      };
    });
  }
}

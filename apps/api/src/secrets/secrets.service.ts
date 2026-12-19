import { BadRequestException, Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { appSecrets, inArray, sql, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';

export type SecretGroup = 'sports' | 'push' | 'ai' | 'payments' | 'casino';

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
  { name: 'VAPID_SUBJECT', group: 'push', label: 'Contact for push services', secret: false, help: 'mailto:you@yourdomain.com or https://yourdomain.com', pattern: /^(mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/\S+)$/, patternMessage: 'Use mailto:you@domain.com or https://...' },
  { name: 'VAPID_PUBLIC_KEY', group: 'push', label: 'Public key', secret: false, pattern: /^[A-Za-z0-9_-]{80,100}$/, patternMessage: 'Use the Generate button' },
  { name: 'VAPID_PRIVATE_KEY', group: 'push', label: 'Private key', secret: true, pattern: /^[A-Za-z0-9_-]{40,50}$/, patternMessage: 'Use the Generate button' },
  { name: 'DISCHUB_API_KEY', group: 'payments', label: 'Dischub API key', secret: true, help: 'dischub.co.zw → Dashboard → API (sent as X-Api-Key)', pattern: /^[A-Za-z0-9._:+/=-]{16,200}$/, patternMessage: 'This does not look like a Dischub API key' },
  { name: 'DISCHUB_MERCHANT_EMAIL', group: 'payments', label: 'Dischub merchant email', secret: false, help: 'The email of your Dischub business account: payments go to this account', pattern: /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}$/, patternMessage: 'Enter an email address' },
  { name: 'DISCHUB_MERCHANT_NAME', group: 'payments', label: 'Name on the EcoCash prompt', secret: false, help: 'Shown to players when they approve on their phone (default: BetProStar)', pattern: /^[A-Za-z0-9 .,&'-]{2,100}$/, patternMessage: 'Use 2 to 100 letters, numbers and spaces' },
  { name: 'HZURA_API_KEY', group: 'casino', label: 'HZURA API key', secret: true, help: 'From HZURA (shown once). Also give HZURA this server\'s IP address for their allow-list.', pattern: /^[A-Za-z0-9._:+/=-]{16,300}$/, patternMessage: 'This does not look like a HZURA API key' },
  { name: 'HZURA_SIGNING_SECRET', group: 'casino', label: 'Wallet signing secret', secret: true, help: 'The secret HZURA signs wallet calls with. Needed for real-money play (demo works without it).', pattern: /^\S{16,300}$/, patternMessage: 'Use the secret exactly as HZURA gave it (16 characters or more, no spaces)' },
  {
    name: 'HZURA_MODE',
    group: 'casino',
    label: 'HZURA account',
    secret: false,
    help: 'Sandbox for testing with HZURA\'s test keys; Live once HZURA gives you live keys. The key and secret must match the account chosen here.',
    options: [
      { value: 'live', label: 'Live' },
      { value: 'sandbox', label: 'Sandbox (testing)' },
    ],
  },
  { name: 'HZURA_CURRENCY', group: 'casino', label: 'Player currency', secret: false, help: 'The currency players play casino games in (default USD). It must be enabled on your HZURA account.', pattern: /^[A-Z]{3}$/, patternMessage: 'Three capital letters, e.g. USD' },
  {
    name: 'GEMINI_SUPPORT',
    group: 'ai',
    label: 'AI support assistant',
    secret: false,
    help: 'When on, Google Gemini answers players in the support chat and hands them to your team when it cannot help.',
    options: [
      { value: 'on', label: 'On' },
      { value: 'off', label: 'Off' },
    ],
  },
  {
    name: 'GEMINI_API_KEY',
    group: 'ai',
    label: 'Google Gemini API key',
    secret: true,
    help: 'aistudio.google.com → Get API key (starts with AIza), or a Vertex AI express key from Google Cloud (starts with AQ.)',
    pattern: /^[A-Za-z0-9._-]{30,200}$/,
    patternMessage: 'A Gemini key is 30 to 200 letters, numbers, dots, - or _ (it usually starts with AIza or AQ.)',
  },
  {
    name: 'GEMINI_MODEL',
    group: 'ai',
    label: 'Gemini model',
    secret: false,
    help: 'Flash is fast and cheap; Pro is smarter but slower.',
    options: [
      { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (recommended)' },
      { value: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (cheapest)' },
      { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    ],
  },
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

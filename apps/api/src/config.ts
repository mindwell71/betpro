import { z } from 'zod';
import { isValidTimeZone } from '@betpro/shared';

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');
const DEV_AUTH_SECRET = 'dev-only-insecure-secret-change-me-0123456789';

const envSchema = z
  .object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url(),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  /** The public website address (https://yourdomain.com). Paynow sends payment updates to <this>/api/v1/payments/paynow/result. */
  PUBLIC_SITE_URL: z.string().url().optional(),
  /** Set to "true" when running behind Nginx/Docker so client IPs come from X-Forwarded-For. */
  ADMIN_SESSION_HOURS: z.coerce.number().int().min(1).max(72).default(12),
  ADMIN_MAX_FAILED_LOGINS_PER_IP: z.coerce.number().int().min(1).default(20),
  TRUST_PROXY: bool,

  /** Secret used to sign one-time SMS codes. Required (32+ chars) in production. */
  AUTH_SECRET: z.string().min(32).default(DEV_AUTH_SECRET),
  /** Time zone for reporting periods ("today", "this month"…). */
  REPORTS_TIMEZONE: z.string().default('Africa/Harare').refine(isValidTimeZone, 'must be an IANA time zone such as Africa/Harare'),
  USER_SESSION_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Comma-separated ISO country codes players may register from (empty = any country). */
  ALLOWED_PHONE_COUNTRIES: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)),
  DEFAULT_PHONE_COUNTRY: z.string().length(2).toUpperCase().optional(),

  /* API-Football (sports data). Without a key the sync worker stays idle. */
  API_FOOTBALL_KEY: z.string().optional(),
  API_FOOTBALL_BASE_URL: z.string().url().default('https://v3.football.api-sports.io'),
  /** Bookmaker whose prices we take (8 = Bet365 in API-Football). */
  API_FOOTBALL_BOOKMAKER: z.coerce.number().int().positive().default(8),
  /** Optional comma-separated league ids to import (empty = all leagues that have odds). */
  API_FOOTBALL_LEAGUES: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0)),
  API_FOOTBALL_DAYS_AHEAD: z.coerce.number().int().min(0).max(14).default(7),
  API_FOOTBALL_MAX_ODDS_PAGES: z.coerce.number().int().min(1).max(5000).default(2000),
  /** Daily quota of the plan (Mega = 75,000) and when it resets (00:00 UTC = 02:00 CAT). */
  API_FOOTBALL_DAILY_LIMIT: z.coerce.number().int().min(100).default(75_000),
  API_FOOTBALL_RESET_UTC_HOUR: z.coerce.number().int().min(0).max(23).default(0),
  /** Share of the daily quota kept back from the scheduled jobs. 0: all 75,000 are used (unused requests expire at the reset anyway). */
  API_FOOTBALL_RESERVE_PERCENT: z.coerce.number().min(0).max(90).default(0),
  /** Extra fixed reserve in requests (the larger of the two applies). */
  API_FOOTBALL_RESERVE: z.coerce.number().int().min(0).default(0),
  /** Fetching hours, Zimbabwe time: "02-24" = from 02:00 to midnight. No API requests outside them. */
  SYNC_OPERATING_HOURS: z.string().default('02-24'),
  /** Requests are spaced to stay under this per-minute rate. */
  API_FOOTBALL_MAX_PER_MINUTE: z.coerce.number().int().min(1).default(450),
  /* How often each job runs (see docs/SPORTS_DATA.md for the request budget). */
  SYNC_LIVE_ODDS_SECONDS: z.coerce.number().int().min(1).default(30),
  SYNC_LIVE_SCORES_SECONDS: z.coerce.number().int().min(1).default(30),
  /** Live match events (goals, cards, substitutions) and statistics. */
  SYNC_LIVE_DETAILS_SECONDS: z.coerce.number().int().min(10).default(60),
  SYNC_RESULTS_SECONDS: z.coerce.number().int().min(5).default(60),
  SYNC_ODDS_NEAR_MINUTES: z.coerce.number().int().min(1).default(180),
  SYNC_ODDS_FAR_MINUTES: z.coerce.number().int().min(5).default(180),
  SYNC_FIXTURES_MINUTES: z.coerce.number().int().min(1).default(15),
  /** After each 3-hourly odds run (both), upcoming matches (next 7 days) with no or fewer open markets than this are fetched one by one. */
  SYNC_ODDS_FILL_BELOW_MARKETS: z.coerce.number().int().min(0).default(40),
  SYNC_ODDS_FILL_MAX_PER_RUN: z.coerce.number().int().min(0).default(1000),
  SYNC_STANDINGS_MINUTES: z.coerce.number().int().min(10).default(60),
  /** Most league tables fetched in one hourly run (leagues with the oldest table go first). */
  SYNC_STANDINGS_MAX_PER_RUN: z.coerce.number().int().min(1).default(400),
  /** Head to head (earlier meetings) for matches in the next 48 hours: checked this often, each match refreshed once a day. */
  SYNC_H2H_MINUTES: z.coerce.number().int().min(10).default(60),
  SYNC_H2H_MAX_PER_RUN: z.coerce.number().int().min(0).default(150),
  /** Team information is refreshed this often per league. */
  SYNC_TEAMS_HOURS: z.coerce.number().int().min(1).default(24),

  /* Live betting. */
  LIVE_BETTING_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  /** Live bets are re-checked after this delay; refused if odds moved or the market closed. */
  LIVE_BET_DELAY_SECONDS: z.coerce.number().min(0).max(30).default(5),
  /** Live prices older than this are treated as suspended. */
  LIVE_ODDS_MAX_AGE_SECONDS: z.coerce.number().int().min(5).default(45),

  /* Betting rules. */
  /** A selection whose match hasn't started this many hours after kick-off is voided. */
  POSTPONED_VOID_HOURS: z.coerce.number().min(0.25).max(240).default(2),

  /* Betting limits (US cents). */
  BET_MIN_STAKE_CENTS: z.coerce.number().int().min(1).default(50),
  BET_MAX_STAKE_CENTS: z.coerce.number().int().min(1).default(50_000),
  BET_MAX_PAYOUT_CENTS: z.coerce.number().int().min(1).default(500_000),
  BET_MAX_SELECTIONS: z.coerce.number().int().min(1).max(50).default(30),

  /** log = print codes to the server log (development only); memory = tests only. */
  /** Optional: normally chosen in the admin panel. log = print codes to the server log (development only); memory = tests only. */
  SMS_PROVIDER: z.enum(['africastalking', 'twilio', 'beem', 'smspop', 'log', 'memory']).optional(),
  SMS_BRAND: z.string().min(1).max(20).default('BetProStar'),
  SMS_MAX_PER_IP_PER_HOUR: z.coerce.number().int().min(1).default(15),
  AT_USERNAME: z.string().optional(),
  AT_API_KEY: z.string().optional(),
  AT_SENDER_ID: z.string().optional(),
  AT_SANDBOX: bool,
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  /** A Twilio phone number (+1...) or a Messaging Service SID (MG...). */
  TWILIO_FROM: z.string().optional(),
  /** Beem Africa: Multicountry username/password, or SMS API key/secret; plus an approved sender ID. */
  BEEM_USERNAME: z.string().optional(),
  BEEM_PASSWORD: z.string().optional(),
  BEEM_API_KEY: z.string().optional(),
  BEEM_SECRET_KEY: z.string().optional(),
  BEEM_SENDER_ID: z.string().optional(),
  /** SMSPoP (Zimbabwe): API token from the dashboard (API Tokens) and an approved sender ID. */
  SMSPOP_API_TOKEN: z.string().optional(),
  SMSPOP_SENDER_ID: z.string().optional(),

  /** Database queries taking longer than this are cancelled (the worker uses 60 s). */
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(20_000),

  /* Housekeeping. */
  /** Finished matches older than this (with no tickets) are deleted. */
  OLD_MATCH_DAYS: z.coerce.number().int().min(3).max(3650).default(30),
  /** A selection with no official result this long after kick-off is voided (tickets never hang). */
  NO_RESULT_VOID_HOURS: z.coerce.number().int().min(24).max(24 * 30).default(72),

  /* Chat. */
  /** Where chat pictures are stored (a Docker volume in production). */
  CHAT_UPLOAD_DIR: z.string().min(1).default('./data/chat-images'),
  /** A player gets at most one "new group messages" push per this many minutes. */
  CHAT_GROUP_PUSH_MINUTES: z.coerce.number().int().min(1).max(1440).default(10),

  /* Push notifications (Web Push / VAPID). Generate keys once with: pnpm push:keys */
  /** webpush = real push services; memory = tests only. */
  PUSH_PROVIDER: z.enum(['webpush', 'memory']).default('webpush'),
  VAPID_PUBLIC_KEY: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/, 'must be a VAPID public key (pnpm push:keys)').optional(),
  VAPID_PRIVATE_KEY: z.string().regex(/^[A-Za-z0-9_-]{40,50}$/, 'must be a VAPID private key (pnpm push:keys)').optional(),
  /** Contact for push services: mailto:you@example.com or https://your-site. */
  VAPID_SUBJECT: z.string().regex(/^(mailto:\S+@\S+|https:\/\/\S+)$/, 'must be mailto:... or https://...').optional(),
})
  .superRefine((env, ctx) => {
    const need = (keys: (keyof typeof env)[], why: string) => {
      for (const k of keys) if (!env[k]) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [k], message: `required ${why}` });
    };
    if (env.SMS_PROVIDER === 'africastalking') need(['AT_USERNAME', 'AT_API_KEY'], "for SMS_PROVIDER=africastalking");
    if (env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY) need(['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'], 'for push notifications');
    if (env.SMS_PROVIDER === 'twilio') need(['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM'], 'for SMS_PROVIDER=twilio');
    if (env.SMS_PROVIDER === 'smspop') need(['SMSPOP_API_TOKEN', 'SMSPOP_SENDER_ID'], 'for SMS_PROVIDER=smspop');
    if (env.SMS_PROVIDER === 'beem') {
      need(['BEEM_SENDER_ID'], 'for SMS_PROVIDER=beem');
      if (!(env.BEEM_USERNAME && env.BEEM_PASSWORD) && !(env.BEEM_API_KEY && env.BEEM_SECRET_KEY)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['BEEM_USERNAME'], message: 'for SMS_PROVIDER=beem: BEEM_USERNAME and BEEM_PASSWORD (Multicountry), or BEEM_API_KEY and BEEM_SECRET_KEY' });
      }
    }
    if (env.NODE_ENV === 'production') {
      if (env.SMS_PROVIDER === 'log' || env.SMS_PROVIDER === 'memory') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['SMS_PROVIDER'], message: 'a real SMS provider (smspop, africastalking, twilio or beem) is required in production' });
      }
      if (env.PUSH_PROVIDER === 'memory') ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['PUSH_PROVIDER'], message: 'memory is for tests only' });
      if (env.AUTH_SECRET === DEV_AUTH_SECRET) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['AUTH_SECRET'], message: 'set a unique random secret in production' });
      }
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // docker compose passes unset optional values as empty strings: treat them as not set.
  const parsed = envSchema.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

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

  /** log = print codes to the server log (development only); memory = tests only. */
  SMS_PROVIDER: z.enum(['africastalking', 'twilio', 'log', 'memory']).default('log'),
  SMS_BRAND: z.string().min(1).max(20).default('BetPro'),
  SMS_MAX_PER_IP_PER_HOUR: z.coerce.number().int().min(1).default(15),
  AT_USERNAME: z.string().optional(),
  AT_API_KEY: z.string().optional(),
  AT_SENDER_ID: z.string().optional(),
  AT_SANDBOX: bool,
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  /** A Twilio phone number (+1...) or a Messaging Service SID (MG...). */
  TWILIO_FROM: z.string().optional(),
})
  .superRefine((env, ctx) => {
    const need = (keys: (keyof typeof env)[], why: string) => {
      for (const k of keys) if (!env[k]) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [k], message: `required ${why}` });
    };
    if (env.SMS_PROVIDER === 'africastalking') need(['AT_USERNAME', 'AT_API_KEY'], "for SMS_PROVIDER=africastalking");
    if (env.SMS_PROVIDER === 'twilio') need(['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM'], 'for SMS_PROVIDER=twilio');
    if (env.NODE_ENV === 'production') {
      if (env.SMS_PROVIDER === 'log' || env.SMS_PROVIDER === 'memory') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['SMS_PROVIDER'], message: 'a real SMS provider (africastalking or twilio) is required in production' });
      }
      if (env.AUTH_SECRET === DEV_AUTH_SECRET) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['AUTH_SECRET'], message: 'set a unique random secret in production' });
      }
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

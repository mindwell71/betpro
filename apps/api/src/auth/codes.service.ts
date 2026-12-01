import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { and, count, desc, eq, gt, isNull, phoneCodes, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { SMS_SENDER, type SmsSender } from '../sms/sms';
import { SecretsService } from '../secrets/secrets.service';
import { WindowCounter } from '../common/limiter';

export type CodePurpose = 'verify_phone' | 'reset_password';

export const CODE_TTL_MINUTES = 10;
export const RESEND_COOLDOWN_SECONDS = 60;
const MAX_CODES_PER_PHONE_PER_HOUR = 5;
const MAX_ATTEMPTS_PER_CODE = 5;

export class TooManyRequests extends HttpException {
  constructor(message: string, retryAfterSeconds?: number) {
    super({ message, reason: 'rate_limited', retryAfter: retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

export type CheckResult = 'ok' | 'invalid' | 'expired' | 'too_many_attempts';

/** Creates, sends and checks one-time SMS codes. Only an HMAC of each code is stored. */
@Injectable()
export class CodesService {
  private readonly logger = new Logger('Codes');
  private readonly perIp = new WindowCounter(60 * 60 * 1000);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    @Inject(SecretsService) private readonly secrets: SecretsService,
  ) {}

  private hash(phone: string, purpose: CodePurpose, code: string): string {
    return createHmac('sha256', this.config.AUTH_SECRET).update(`${purpose}:${phone}:${code}`).digest('hex');
  }

  /** Sends a fresh code, enforcing cool-down and hourly limits. Earlier codes stop working. */
  async send(phone: string, purpose: CodePurpose, ip: string): Promise<{ resendAfter: number }> {
    const db = this.handle.db;
    const [last] = await db
      .select({ createdAt: phoneCodes.createdAt })
      .from(phoneCodes)
      .where(and(eq(phoneCodes.phone, phone), eq(phoneCodes.purpose, purpose)))
      .orderBy(desc(phoneCodes.createdAt))
      .limit(1);
    if (last) {
      const wait = Math.ceil(RESEND_COOLDOWN_SECONDS - (Date.now() - last.createdAt.getTime()) / 1000);
      if (wait > 0) throw new TooManyRequests(`Please wait ${wait} seconds before requesting another code.`, wait);
    }
    const [recent] = await db
      .select({ n: count() })
      .from(phoneCodes)
      .where(and(eq(phoneCodes.phone, phone), gt(phoneCodes.createdAt, new Date(Date.now() - 3_600_000))));
    if (Number(recent!.n) >= MAX_CODES_PER_PHONE_PER_HOUR) {
      throw new TooManyRequests('Too many codes requested for this number. Try again in an hour.');
    }
    if (this.perIp.count(ip) >= this.config.SMS_MAX_PER_IP_PER_HOUR) {
      throw new TooManyRequests('Too many codes requested from your network. Try again later.');
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await db
      .update(phoneCodes)
      .set({ consumedAt: new Date() })
      .where(and(eq(phoneCodes.phone, phone), eq(phoneCodes.purpose, purpose), isNull(phoneCodes.consumedAt)));
    const [row] = await db
      .insert(phoneCodes)
      .values({
        phone,
        purpose,
        codeHash: this.hash(phone, purpose, code),
        expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60_000),
        ip: ip.slice(0, 64),
      })
      .returning({ id: phoneCodes.id });
    this.perIp.add(ip);

    const brand = this.secrets.get('SMS_BRAND') ?? 'BetProStar';
    const text =
      purpose === 'verify_phone'
        ? `${code} is your ${brand} verification code. It expires in ${CODE_TTL_MINUTES} minutes. Never share it with anyone.`
        : `${code} is your ${brand} password reset code. It expires in ${CODE_TTL_MINUTES} minutes. If you did not ask for this, ignore this message.`;
    try {
      await this.sms.send(phone, text);
    } catch (err) {
      this.logger.error(`SMS to ${phone.slice(0, 5)}… failed via ${this.sms.name}: ${err instanceof Error ? err.message : err}`);
      await db.delete(phoneCodes).where(eq(phoneCodes.id, row!.id));
      throw new ServiceUnavailableException({ message: "We couldn't send the SMS right now. Please try again in a moment.", reason: 'sms_failed' });
    }
    return { resendAfter: RESEND_COOLDOWN_SECONDS };
  }

  /** Checks a code. A correct code can only be used once; each code allows 5 tries. */
  async check(phone: string, purpose: CodePurpose, code: string): Promise<CheckResult> {
    if (!/^\d{6}$/.test(code)) return 'invalid';
    const db = this.handle.db;
    const [row] = await db
      .select()
      .from(phoneCodes)
      .where(and(eq(phoneCodes.phone, phone), eq(phoneCodes.purpose, purpose), isNull(phoneCodes.consumedAt)))
      .orderBy(desc(phoneCodes.createdAt))
      .limit(1);
    if (!row) return 'expired';
    if (row.expiresAt <= new Date()) return 'expired';
    if (row.attempts >= MAX_ATTEMPTS_PER_CODE) return 'too_many_attempts';

    const expected = Buffer.from(row.codeHash, 'hex');
    const actual = Buffer.from(this.hash(phone, purpose, code), 'hex');
    if (!timingSafeEqual(expected, actual)) {
      await db.update(phoneCodes).set({ attempts: row.attempts + 1 }).where(eq(phoneCodes.id, row.id));
      return row.attempts + 1 >= MAX_ATTEMPTS_PER_CODE ? 'too_many_attempts' : 'invalid';
    }
    // Consume atomically so the same code can't be used twice in parallel.
    const used = await db
      .update(phoneCodes)
      .set({ consumedAt: new Date() })
      .where(and(eq(phoneCodes.id, row.id), isNull(phoneCodes.consumedAt)))
      .returning({ id: phoneCodes.id });
    return used.length === 1 ? 'ok' : 'expired';
  }
}

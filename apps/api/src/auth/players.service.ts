import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { agents, and, eq, gt, isNull, sql, userSessions, users, type DbHandle } from '@betpro/db';
import { maskPhone, normalizePhone } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { hashPassword, PLAYER_SCRYPT_N, verifyPassword } from '../common/password';
import { WindowCounter } from '../common/limiter';
import { CodesService, TooManyRequests, type CheckResult } from './codes.service';

export interface PlayerIdentity {
  id: number;
  phone: string;
  countryCode: string;
  status: 'pending' | 'active' | 'suspended';
  sessionId: number;
  createdAt: Date;
  /** Staff opened this session from the admin panel ("Log in as player"): view only. */
  staffView: boolean;
}

export interface SessionResult {
  token: string;
  expiresAt: Date;
  player: { id: number; phone: string; countryCode: string };
}

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

const CODE_MESSAGES: Record<Exclude<CheckResult, 'ok'>, string> = {
  invalid: 'That code is not correct. Check the SMS and try again.',
  expired: 'That code has expired. Request a new one.',
  too_many_attempts: 'Too many wrong codes. Request a new one.',
};

@Injectable()
export class PlayersService {
  private readonly ipFailures = new WindowCounter(15 * 60 * 1000);
  private dummyHash: Promise<string> | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CodesService) private readonly codes: CodesService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** Validates the number and the operator's allowed-country list. */
  parsePhone(input: string, country?: string): { e164: string; country: string } {
    const parsed = normalizePhone(input, country ?? this.config.DEFAULT_PHONE_COUNTRY);
    if (!parsed) throw new BadRequestException({ message: 'Enter a valid mobile number', reason: 'invalid_phone' });
    const allowed = this.config.ALLOWED_PHONE_COUNTRIES;
    if (allowed.length > 0 && !allowed.includes(parsed.country)) {
      throw new BadRequestException({ message: 'BetProStar is not available for phone numbers from this country yet', reason: 'country_not_allowed' });
    }
    return parsed;
  }

  private codeError(result: Exclude<CheckResult, 'ok'>): never {
    throw new BadRequestException({ message: CODE_MESSAGES[result], reason: `code_${result}` });
  }

  private async createSession(userId: number, ip: string, ua?: string): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.config.USER_SESSION_DAYS * 86_400_000);
    await this.db.insert(userSessions).values({ userId, tokenHash: hashToken(token), expiresAt, ip: ip.slice(0, 64), userAgent: ua?.slice(0, 300) ?? null });
    return { token, expiresAt };
  }

  /* ---------------- registration ---------------- */

  /** The name is set here only; players can't change it afterwards (staff can, later, if needed). */
  async register(phoneInput: string, country: string | undefined, password: string, fullName: string, ip: string, referralCode?: string) {
    const phone = this.parsePhone(phoneInput, country);
    const [existing] = await this.db.select().from(users).where(eq(users.phone, phone.e164)).limit(1);
    if (existing && existing.status !== 'pending') {
      throw new ConflictException({ message: 'This phone number is already registered. Log in instead.', reason: 'phone_taken' });
    }
    const passwordHash = await hashPassword(password, PLAYER_SCRYPT_N);
    if (existing) {
      // Unverified sign-up repeated (e.g. typo in password): replace it.
      await this.db.update(users).set({ passwordHash, countryCode: phone.country, fullName }).where(eq(users.id, existing.id));
    } else {
      await this.db.insert(users).values({ phone: phone.e164, countryCode: phone.country, fullName, passwordHash }).onConflictDoNothing();
    }
    if (referralCode) await this.attributeToAgent(phone.e164, referralCode);
    const { resendAfter } = await this.codes.send(phone.e164, 'verify_phone', ip);
    return { phone: phone.e164, maskedPhone: maskPhone(phone.e164), resendAfter };
  }

  /** Links a new, still-unverified player to the agent whose link they used (first agent wins). */
  private async attributeToAgent(phone: string, code: string) {
    const [agent] = await this.db
      .select({ id: agents.id, userId: agents.userId })
      .from(agents)
      .where(and(eq(agents.code, code.toUpperCase()), eq(agents.status, 'active')))
      .limit(1);
    if (!agent) return;
    await this.db
      .update(users)
      .set({ referredByAgentId: agent.id })
      .where(and(eq(users.phone, phone), isNull(users.referredByAgentId), eq(users.status, 'pending'), sql`${users.id} <> ${agent.userId}`));
  }

  async profile(userId: number) {
    const [row] = await this.db
      .select({ fullName: users.fullName, agentId: agents.id })
      .from(users)
      .leftJoin(agents, eq(agents.userId, users.id))
      .where(eq(users.id, userId))
      .limit(1);
    return { fullName: row?.fullName ?? null, isAgent: Boolean(row?.agentId) };
  }

  async verifyPhone(phoneInput: string, code: string, ip: string, ua?: string): Promise<SessionResult> {
    const phone = this.parsePhone(phoneInput);
    const [user] = await this.db.select().from(users).where(eq(users.phone, phone.e164)).limit(1);
    if (!user || user.status !== 'pending') {
      throw new BadRequestException({ message: 'There is no pending registration for this number.', reason: 'not_pending' });
    }
    const result = await this.codes.check(phone.e164, 'verify_phone', code);
    if (result !== 'ok') this.codeError(result);
    await this.db
      .update(users)
      .set({ status: 'active', phoneVerifiedAt: new Date(), lastLoginAt: new Date(), failedLogins: 0, lockedUntil: null })
      .where(eq(users.id, user.id));
    const s = await this.createSession(user.id, ip, ua);
    return { ...s, player: { id: user.id, phone: user.phone, countryCode: user.countryCode } };
  }

  /** Resend a code. For password resets this never reveals whether the number is registered. */
  async resend(phoneInput: string, purpose: 'verify_phone' | 'reset_password', ip: string) {
    const phone = this.parsePhone(phoneInput);
    const [user] = await this.db.select({ status: users.status }).from(users).where(eq(users.phone, phone.e164)).limit(1);
    const eligible = purpose === 'verify_phone' ? user?.status === 'pending' : user?.status === 'active';
    if (!eligible) {
      if (purpose === 'verify_phone') throw new BadRequestException({ message: 'There is no pending registration for this number.', reason: 'not_pending' });
      return { maskedPhone: maskPhone(phone.e164), resendAfter: 60 };
    }
    const { resendAfter } = await this.codes.send(phone.e164, purpose, ip);
    return { maskedPhone: maskPhone(phone.e164), resendAfter };
  }

  /* ---------------- login ---------------- */

  async login(phoneInput: string, country: string | undefined, password: string, ip: string, ua?: string): Promise<SessionResult> {
    if (this.ipFailures.count(ip) >= 30) throw new TooManyRequests('Too many failed attempts from your network. Try again later.');
    const phone = normalizePhone(phoneInput, country ?? this.config.DEFAULT_PHONE_COUNTRY);
    const [user] = phone ? await this.db.select().from(users).where(eq(users.phone, phone.e164)).limit(1) : [];

    if (!user) {
      this.dummyHash ??= hashPassword('dummy-password-1', PLAYER_SCRYPT_N);
      await verifyPassword(password, await this.dummyHash);
      this.ipFailures.add(ip);
      throw new UnauthorizedException({ message: 'Wrong phone number or password', reason: 'invalid' });
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new HttpException({ message: 'Too many failed attempts. Try again in 15 minutes or reset your password.', reason: 'locked' }, HttpStatus.UNAUTHORIZED);
    }
    if (!(await verifyPassword(password, user.passwordHash))) {
      this.ipFailures.add(ip);
      const failed = user.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.db
        .update(users)
        .set({ failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : user.lockedUntil })
        .where(eq(users.id, user.id));
      throw new UnauthorizedException(
        lock
          ? { message: 'Too many failed attempts. Try again in 15 minutes or reset your password.', reason: 'locked' }
          : { message: 'Wrong phone number or password', reason: 'invalid' },
      );
    }
    if (user.status === 'suspended') {
      throw new ForbiddenException({ message: 'This account is suspended. Please contact support.', reason: 'suspended' });
    }
    if (user.status === 'pending') {
      // Right password but phone never verified: send a fresh code automatically.
      let resendAfter = 0;
      try {
        resendAfter = (await this.codes.send(user.phone, 'verify_phone', ip)).resendAfter;
      } catch (err) {
        if (!(err instanceof TooManyRequests)) throw err;
      }
      throw new ForbiddenException({
        message: 'Verify your phone number to continue. We sent you a code.',
        reason: 'unverified',
        phone: user.phone,
        maskedPhone: maskPhone(user.phone),
        resendAfter,
      });
    }
    this.ipFailures.reset(ip);
    await this.db.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, user.id));
    const s = await this.createSession(user.id, ip, ua);
    return { ...s, player: { id: user.id, phone: user.phone, countryCode: user.countryCode } };
  }

  /* ---------------- password reset ---------------- */

  async forgotPassword(phoneInput: string, country: string | undefined, ip: string) {
    const phone = this.parsePhone(phoneInput, country);
    const [user] = await this.db.select({ status: users.status }).from(users).where(eq(users.phone, phone.e164)).limit(1);
    if (user?.status === 'active') {
      try {
        await this.codes.send(phone.e164, 'reset_password', ip);
      } catch (err) {
        // Don't reveal whether the number exists via the cool-down message.
        if (!(err instanceof TooManyRequests)) throw err;
      }
    }
    return { phone: phone.e164, maskedPhone: maskPhone(phone.e164), resendAfter: 60 };
  }

  async resetPassword(phoneInput: string, code: string, newPassword: string, ip: string, ua?: string): Promise<SessionResult> {
    const phone = this.parsePhone(phoneInput);
    const [user] = await this.db.select().from(users).where(eq(users.phone, phone.e164)).limit(1);
    const result = user && user.status === 'active' ? await this.codes.check(phone.e164, 'reset_password', code) : 'invalid';
    if (result !== 'ok') this.codeError(result);
    await this.db
      .update(users)
      .set({ passwordHash: await hashPassword(newPassword, PLAYER_SCRYPT_N), failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(users.id, user!.id));
    await this.db.delete(userSessions).where(eq(userSessions.userId, user!.id));
    const s = await this.createSession(user!.id, ip, ua);
    return { ...s, player: { id: user!.id, phone: user!.phone, countryCode: user!.countryCode } };
  }

  /* ---------------- sessions ---------------- */

  async authenticate(token: string): Promise<PlayerIdentity | null> {
    if (!token || token.length > 200) return null;
    const [row] = await this.db
      .select({
        sessionId: userSessions.id,
        id: users.id,
        phone: users.phone,
        countryCode: users.countryCode,
        status: users.status,
        createdAt: users.createdAt,
        staffAdminId: userSessions.staffAdminId,
      })
      .from(userSessions)
      .innerJoin(users, eq(users.id, userSessions.userId))
      .where(and(eq(userSessions.tokenHash, hashToken(token)), gt(userSessions.expiresAt, new Date()), eq(users.status, 'active')))
      .limit(1);
    if (!row) return null;
    const { staffAdminId, ...rest } = row;
    return { ...rest, staffView: staffAdminId !== null };
  }

  /* ---------------- staff tools (admin panel) ---------------- */

  /** "Log in as player": a short, view-only session opened by staff. */
  async createStaffSession(userId: number, adminId: number, ip: string): Promise<{ token: string; expiresAt: Date }> {
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, userId));
    if (!u) throw new NotFoundException('Player not found');
    if (u.status !== 'active') throw new BadRequestException({ message: 'Only active players can be viewed this way', reason: 'player_not_active' });
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 30 * 60_000);
    await this.db.insert(userSessions).values({ userId, tokenHash: hashToken(token), expiresAt, ip: ip.slice(0, 64), userAgent: 'Staff view (admin panel)', staffAdminId: adminId });
    return { token, expiresAt };
  }

  /**
   * Staff set a new password for a player who forgot theirs: the one given, or a temporary one
   * (returned once). The player is signed out everywhere and any lock is lifted.
   */
  async staffSetPassword(userId: number, password: string | null): Promise<{ temporaryPassword: string | null }> {
    const [u] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!u) throw new NotFoundException('Player not found');
    const temporary = password === null ? `${randomBytes(4).toString('hex')}${Math.floor(10 + Math.random() * 89)}` : null;
    await this.db
      .update(users)
      .set({ passwordHash: await hashPassword(password ?? temporary!, PLAYER_SCRYPT_N), failedLogins: 0, lockedUntil: null })
      .where(eq(users.id, userId));
    await this.db.delete(userSessions).where(eq(userSessions.userId, userId));
    return { temporaryPassword: temporary };
  }

  /** Staff correct a player's name or the phone number they log in with. */
  async staffUpdateProfile(userId: number, v: { fullName?: string; phone?: string }) {
    const [u] = await this.db.select({ id: users.id, phone: users.phone, fullName: users.fullName }).from(users).where(eq(users.id, userId));
    if (!u) throw new NotFoundException('Player not found');
    const changes: { fullName?: string; phone?: string; countryCode?: string } = {};
    if (v.fullName !== undefined && v.fullName !== u.fullName) changes.fullName = v.fullName;
    if (v.phone !== undefined) {
      const parsed = this.parsePhone(v.phone);
      if (parsed.e164 !== u.phone) {
        const [taken] = await this.db.select({ id: users.id }).from(users).where(eq(users.phone, parsed.e164));
        if (taken) throw new ConflictException({ message: 'Another player already uses this phone number', reason: 'phone_taken' });
        changes.phone = parsed.e164;
        changes.countryCode = parsed.country;
      }
    }
    if (Object.keys(changes).length) await this.db.update(users).set(changes).where(eq(users.id, userId));
    return { before: { fullName: u.fullName, phone: u.phone }, changes };
  }

  async logout(sessionId: number): Promise<void> {
    await this.db.delete(userSessions).where(eq(userSessions.id, sessionId));
  }
}

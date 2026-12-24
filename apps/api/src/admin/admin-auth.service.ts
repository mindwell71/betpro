import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { adminSessions, adminUsers, and, eq, gt, sql, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { AuditService } from './audit.service';
import { hashPassword, verifyPassword } from '../common/password';

export type AdminRole = 'owner' | 'admin' | 'viewer' | 'staff';
export interface AdminIdentity {
  id: number;
  email: string;
  role: AdminRole;
  sessionId: number;
  /** Staff only: what each section allows (view or manage). */
  permissions?: Record<string, 'view' | 'manage'> | null;
}

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date; admin: { id: number; email: string; role: AdminRole } }
  | { ok: false; reason: 'invalid' | 'locked' | 'throttled' };

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const IP_WINDOW_MS = 15 * 60 * 1000;

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class AdminAuthService {
  /** Failed logins per IP (in memory; resets on restart — account lockout is the durable control). */
  private readonly ipFailures = new Map<string, { count: number; first: number }>();
  /** Used so that logins for unknown emails take as long as real ones. */
  private dummyHash: Promise<string> | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private ipThrottled(ip: string): boolean {
    const f = this.ipFailures.get(ip);
    if (!f) return false;
    if (Date.now() - f.first > IP_WINDOW_MS) {
      this.ipFailures.delete(ip);
      return false;
    }
    return f.count >= this.config.ADMIN_MAX_FAILED_LOGINS_PER_IP;
  }

  private noteIpFailure(ip: string) {
    const f = this.ipFailures.get(ip);
    if (!f || Date.now() - f.first > IP_WINDOW_MS) this.ipFailures.set(ip, { count: 1, first: Date.now() });
    else f.count++;
  }

  async login(emailRaw: string, password: string, ip: string, userAgent?: string): Promise<LoginResult> {
    if (this.ipThrottled(ip)) return { ok: false, reason: 'throttled' };
    const email = emailRaw.trim().toLowerCase();
    const [admin] = await this.db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1);

    if (!admin || !admin.active) {
      this.dummyHash ??= hashPassword('dummy-password-for-timing-1');
      await verifyPassword(password, await this.dummyHash);
      this.noteIpFailure(ip);
      await this.audit.record({ adminId: null, action: 'auth.login_failed', details: { email }, ip });
      return { ok: false, reason: 'invalid' };
    }

    if (admin.lockedUntil && admin.lockedUntil > new Date()) {
      await this.audit.record({ adminId: admin.id, action: 'auth.login_locked', ip });
      return { ok: false, reason: 'locked' };
    }

    if (!(await verifyPassword(password, admin.passwordHash))) {
      this.noteIpFailure(ip);
      const failed = admin.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.db
        .update(adminUsers)
        .set({
          failedLogins: lock ? 0 : failed,
          lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : admin.lockedUntil,
        })
        .where(eq(adminUsers.id, admin.id));
      await this.audit.record({ adminId: admin.id, action: lock ? 'auth.account_locked' : 'auth.login_failed', ip });
      return { ok: false, reason: lock ? 'locked' : 'invalid' };
    }

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.config.ADMIN_SESSION_HOURS * 3_600_000);
    await this.db.transaction(async (tx) => {
      await tx.insert(adminSessions).values({
        adminId: admin.id,
        tokenHash: hashToken(token),
        expiresAt,
        ip: ip.slice(0, 64),
        userAgent: userAgent?.slice(0, 300) ?? null,
      });
      await tx
        .update(adminUsers)
        .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
        .where(eq(adminUsers.id, admin.id));
    });
    this.ipFailures.delete(ip);
    await this.audit.record({ adminId: admin.id, action: 'auth.login', ip });
    return { ok: true, token, expiresAt, admin: { id: admin.id, email: admin.email, role: admin.role } };
  }

  async authenticate(token: string): Promise<AdminIdentity | null> {
    if (!token || token.length > 200) return null;
    const [row] = await this.db
      .select({ sessionId: adminSessions.id, id: adminUsers.id, email: adminUsers.email, role: adminUsers.role, permissions: adminUsers.permissions })
      .from(adminSessions)
      .innerJoin(adminUsers, eq(adminUsers.id, adminSessions.adminId))
      .where(and(eq(adminSessions.tokenHash, hashToken(token)), gt(adminSessions.expiresAt, new Date()), eq(adminUsers.active, true)))
      .limit(1);
    return row ?? null;
  }

  async logout(sessionId: number, adminId: number, ip: string): Promise<void> {
    await this.db.delete(adminSessions).where(eq(adminSessions.id, sessionId));
    await this.audit.record({ adminId, action: 'auth.logout', ip });
  }

  /** Changes the password and signs out every other session of this admin. */
  async changePassword(admin: AdminIdentity, current: string, next: string, ip: string): Promise<boolean> {
    const [row] = await this.db.select().from(adminUsers).where(eq(adminUsers.id, admin.id)).limit(1);
    if (!row || !(await verifyPassword(current, row.passwordHash))) return false;
    await this.db.update(adminUsers).set({ passwordHash: await hashPassword(next) }).where(eq(adminUsers.id, admin.id));
    await this.db
      .delete(adminSessions)
      .where(and(eq(adminSessions.adminId, admin.id), sql`${adminSessions.id} <> ${admin.sessionId}`));
    await this.audit.record({ adminId: admin.id, action: 'auth.password_changed', ip });
    return true;
  }
}

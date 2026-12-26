import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import {
  JOB_FILE_KINDS,
  JOB_FILE_MAX_BYTES,
  JOB_POSITIONS,
  isWorkerPosition,
  jobApplicationSchema,
  staffPermissionsSchema,
  type JobApplicationInput,
  type JobFileKind,
} from '@betpro/shared';
import { adminSessions, adminUsers, and, count, desc, eq, gte, ilike, inArray, isNull, jobApplicationFiles, jobApplications, or, sql, users, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { WorkersModule, WorkersService } from '../workers/workers.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { hashPassword } from '../common/password';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';

const FILE_ID = /^[a-f0-9]{32}$/;
const UPLOADS_PER_DAY = 30;
const REAPPLY_DAYS = 30;
const OPEN = ['new', 'shortlisted'] as const;

const statusSchema = z.object({
  status: z.enum(['new', 'shortlisted', 'rejected']),
  reason: z.string().trim().max(500).optional(),
  note: z.string().trim().max(2000).optional(),
});
const noteSchema = z.object({ note: z.string().trim().max(2000) });
const passwordField = z.string().min(10, 'Use at least 10 characters').max(200);
const approveSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email').max(254),
  fullName: z.string().trim().min(2).max(120),
  permissions: staffPermissionsSchema,
  password: passwordField.optional(),
  note: z.string().trim().max(2000).optional(),
});
const staffCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email').max(254),
  fullName: z.string().trim().min(2).max(120),
  role: z.enum(['staff', 'admin', 'viewer']).default('staff'),
  permissions: staffPermissionsSchema.default({}),
  password: passwordField.optional(),
});
const staffPatchSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  role: z.enum(['staff', 'admin', 'viewer']).optional(),
  permissions: staffPermissionsSchema.optional(),
  active: z.boolean().optional(),
});
const resetSchema = z.object({ password: passwordField.optional() });

const tempPassword = () => randomBytes(9).toString('base64url');

/**
 * "Apply for work at BetProStar": players send their details, CV, ID/passport and pictures; the
 * owner (superadmin) reviews them, and on approval creates a staff login with the sections that
 * person may view or manage. Documents are private: only the owner can open them.
 */
@Injectable()
export class JobsService {
  private readonly dir: string;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(WorkersService) private readonly workers: WorkersService,
  ) {
    this.dir = path.resolve(config.JOB_UPLOAD_DIR);
  }

  private get db() {
    return this.handle.db;
  }

  /* ---------- Documents ---------- */

  async storeFile(userId: number, kind: string, body: unknown) {
    const info = JOB_FILE_KINDS.find((k) => k.key === kind);
    if (!info) throw new BadRequestException({ message: 'Choose what this document is', reason: 'bad_kind' });
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException({ message: 'Choose a file to send', reason: 'no_file' });
    if (body.length > JOB_FILE_MAX_BYTES) throw new BadRequestException({ message: 'That file is too large (5 MB maximum)', reason: 'file_too_large' });
    const [counted] = await this.db
      .select({ n: count() })
      .from(jobApplicationFiles)
      .where(and(eq(jobApplicationFiles.userId, userId), gte(jobApplicationFiles.createdAt, new Date(Date.now() - 86_400_000))));
    if ((counted?.n ?? 0) >= UPLOADS_PER_DAY) throw new BadRequestException({ message: 'Too many files sent today. Try again tomorrow.', reason: 'too_many_files' });

    let data: Buffer;
    let mime: string;
    if (body.subarray(0, 5).toString('latin1') === '%PDF-') {
      // PDFs are kept as sent; they are only ever shown to the owner, sandboxed.
      data = body;
      mime = 'application/pdf';
    } else {
      let format: string | undefined;
      try {
        format = (await sharp(body, { limitInputPixels: 60_000_000 }).metadata()).format;
      } catch {
        format = undefined;
      }
      if (!format || !['jpeg', 'png', 'webp'].includes(format)) {
        throw new BadRequestException({ message: 'Send a PDF, or a JPG, PNG or WebP picture', reason: 'bad_file' });
      }
      // Re-encoding removes anything hidden in the file and the phone's location data.
      data = await sharp(body, { limitInputPixels: 60_000_000, animated: false })
        .rotate()
        .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 85 })
        .toBuffer();
      mime = 'image/webp';
    }
    const id = randomBytes(16).toString('hex');
    await mkdir(this.dir, { recursive: true });
    await writeFile(path.join(this.dir, id), data, { flag: 'wx' });
    await this.db.insert(jobApplicationFiles).values({ id, userId, kind: kind as JobFileKind, mime, bytes: data.length });
    return { id, kind, mime, bytes: data.length };
  }

  async readFile(id: string) {
    if (!FILE_ID.test(id)) return null;
    const [row] = await this.db.select().from(jobApplicationFiles).where(eq(jobApplicationFiles.id, id));
    if (!row) return null;
    try {
      return { mime: row.mime, data: await readFile(path.join(this.dir, id)) };
    } catch {
      return null;
    }
  }

  /* ---------- Applicant ---------- */

  async mine(userId: number) {
    const [last] = await this.db.select().from(jobApplications).where(eq(jobApplications.userId, userId)).orderBy(desc(jobApplications.id)).limit(1);
    if (!last) return { application: null, canApply: true, reapplyAt: null };
    const reapplyAt = last.status === 'rejected' && last.decidedAt ? new Date(last.decidedAt.getTime() + REAPPLY_DAYS * 86_400_000) : null;
    const canApply = last.status === 'rejected' && reapplyAt !== null && reapplyAt <= new Date();
    return {
      application: {
        id: last.id,
        position: last.position,
        status: last.status,
        reason: last.status === 'rejected' ? last.decisionReason : null,
        createdAt: last.createdAt,
        decidedAt: last.decidedAt,
      },
      canApply,
      reapplyAt: canApply ? null : reapplyAt,
    };
  }

  async apply(player: PlayerIdentity, input: JobApplicationInput, ip: string) {
    const state = await this.mine(player.id);
    if (!state.canApply) {
      const a = state.application!;
      throw new ConflictException({
        message: OPEN.includes(a.status as (typeof OPEN)[number])
          ? 'You already have an application being reviewed.'
          : a.status === 'approved'
            ? 'Your application was already approved.'
            : 'You can apply again 30 days after your last application was declined.',
        reason: 'already_applied',
      });
    }
    const ids = [...new Set(input.fileIds)];
    const files = await this.db
      .select()
      .from(jobApplicationFiles)
      .where(and(inArray(jobApplicationFiles.id, ids), eq(jobApplicationFiles.userId, player.id), isNull(jobApplicationFiles.applicationId)));
    if (files.length !== ids.length) throw new BadRequestException({ message: 'Some documents were not found. Upload them again.', reason: 'bad_files' });
    for (const k of JOB_FILE_KINDS) {
      const n = files.filter((f) => f.kind === k.key).length;
      if (k.required && n === 0) throw new BadRequestException({ message: `Add your ${k.label}`, reason: `missing_${k.key}` });
      if (n > k.max) throw new BadRequestException({ message: `At most ${k.max} files for ${k.label}`, reason: `too_many_${k.key}` });
    }
    return this.db.transaction(async (tx) => {
      const [app] = await tx
        .insert(jobApplications)
        .values({
          userId: player.id,
          position: input.position,
          fullName: input.fullName,
          phone: player.phone,
          email: input.email,
          province: input.province,
          country: input.country,
          town: input.town ?? '',
          salaryBand: input.salaryBand,
          experienceLevel: input.experienceLevel,
          experience: input.experience,
          knowsUs: input.knowsUs,
          whatsappChannels: input.whatsappChannels,
          whatsappFollowers: input.whatsappFollowers ?? null,
          supportPlan: input.supportPlan,
          ip: ip.slice(0, 64),
        })
        .returning();
      await tx.update(jobApplicationFiles).set({ applicationId: app!.id }).where(inArray(jobApplicationFiles.id, ids));
      return { id: app!.id, status: app!.status };
    });
  }

  /* ---------- Owner review ---------- */

  async list(f: { status?: string; position?: string; q?: string; page?: number }) {
    const conds = [];
    if (f.status && f.status !== 'all') conds.push(eq(jobApplications.status, f.status as 'new'));
    if (f.position) conds.push(eq(jobApplications.position, f.position));
    if (f.q) conds.push(or(ilike(jobApplications.fullName, `%${f.q}%`), ilike(jobApplications.phone, `%${f.q}%`), ilike(jobApplications.email, `%${f.q}%`), ilike(jobApplications.province, `%${f.q}%`)));
    const page = Math.max(1, f.page ?? 1);
    const rows = await this.db
      .select()
      .from(jobApplications)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(jobApplications.createdAt))
      .limit(50)
      .offset((page - 1) * 50);
    const byStatus = await this.db.select({ status: jobApplications.status, n: count() }).from(jobApplications).groupBy(jobApplications.status);
    const counts = { new: 0, shortlisted: 0, approved: 0, rejected: 0 } as Record<string, number>;
    for (const r of byStatus) counts[r.status] = r.n;
    return { data: rows, counts, page };
  }

  async get(id: number) {
    const [app] = await this.db.select().from(jobApplications).where(eq(jobApplications.id, id));
    if (!app) throw new NotFoundException('Application not found');
    const files = await this.db
      .select({ id: jobApplicationFiles.id, kind: jobApplicationFiles.kind, mime: jobApplicationFiles.mime, bytes: jobApplicationFiles.bytes })
      .from(jobApplicationFiles)
      .where(eq(jobApplicationFiles.applicationId, id))
      .orderBy(jobApplicationFiles.createdAt);
    const [player] = await this.db.select({ id: users.id, phone: users.phone, status: users.status, createdAt: users.createdAt }).from(users).where(eq(users.id, app.userId));
    const staff = app.adminUserId
      ? (await this.db.select({ id: adminUsers.id, email: adminUsers.email, active: adminUsers.active }).from(adminUsers).where(eq(adminUsers.id, app.adminUserId)))[0] ?? null
      : null;
    const others = await this.db
      .select({ id: jobApplications.id, status: jobApplications.status, createdAt: jobApplications.createdAt })
      .from(jobApplications)
      .where(and(eq(jobApplications.userId, app.userId), sql`${jobApplications.id} <> ${id}`))
      .orderBy(desc(jobApplications.id));
    return { ...app, files, player: player ?? null, staff, others };
  }

  async setStatus(id: number, v: z.infer<typeof statusSchema>, admin: AdminIdentity, ip: string) {
    const app = await this.get(id);
    if (app.status === 'approved') throw new BadRequestException({ message: 'This application is already approved', reason: 'approved' });
    if (v.status === 'rejected' && !v.reason) throw new BadRequestException({ message: 'Give the applicant a reason', reason: 'reason_required' });
    await this.db
      .update(jobApplications)
      .set({
        status: v.status,
        decisionReason: v.status === 'rejected' ? v.reason! : null,
        staffNote: v.note ?? app.staffNote,
        decidedBy: admin.id,
        decidedAt: v.status === 'new' ? null : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(jobApplications.id, id));
    await this.audit.record({ adminId: admin.id, action: `jobs.${v.status}`, entity: 'job_application', entityId: id, details: { reason: v.reason ?? null }, ip });
    if (v.status === 'shortlisted') await this.notifications.notifyUser(app.userId, 'jobs', 'You are shortlisted', 'Good news: your BetProStar job application is shortlisted. We will contact you on your phone or email.', '/careers');
    if (v.status === 'rejected') await this.notifications.notifyUser(app.userId, 'jobs', 'Your job application', `Thank you for applying. Your application was not successful this time: ${v.reason}`, '/careers');
    return this.get(id);
  }

  async saveNote(id: number, note: string, admin: AdminIdentity, ip: string) {
    await this.get(id);
    await this.db.update(jobApplications).set({ staffNote: note, updatedAt: new Date() }).where(eq(jobApplications.id, id));
    await this.audit.record({ adminId: admin.id, action: 'jobs.note', entity: 'job_application', entityId: id, ip });
    return { ok: true };
  }

  /** Approves the application and creates the staff login with the chosen sections. */
  async approve(id: number, v: z.infer<typeof approveSchema>, admin: AdminIdentity, ip: string) {
    const app = await this.get(id);
    if (app.status === 'approved') throw new BadRequestException({ message: 'This application is already approved', reason: 'approved' });
    if (app.status === 'rejected') throw new BadRequestException({ message: 'Move the application back to "New" before approving it', reason: 'rejected' });
    const password = v.password ?? tempPassword();
    const created = await this.createStaffRow({ email: v.email, fullName: v.fullName, role: 'staff', permissions: v.permissions, password });
    await this.db
      .update(jobApplications)
      .set({ status: 'approved', adminUserId: created.id, decidedBy: admin.id, decidedAt: new Date(), staffNote: v.note ?? app.staffNote, updatedAt: new Date() })
      .where(eq(jobApplications.id, id));
    await this.audit.record({ adminId: admin.id, action: 'jobs.approved', entity: 'job_application', entityId: id, details: { staffId: created.id, email: v.email, permissions: v.permissions }, ip });
    await this.notifications.notifyUser(
      app.userId,
      'jobs',
      'Welcome to the BetProStar team',
      'Congratulations: your job application is approved. We will give you your staff login and explain your duties.',
      '/careers',
    );
    return { staffId: created.id, email: v.email, temporaryPassword: v.password ? null : password };
  }

  /**
   * Approves a Till operator or Marketing application after the owner checked the documents: the
   * player becomes a worker with their own link and the monthly targets of the job.
   */
  async approveWorker(id: number, admin: AdminIdentity, ip: string) {
    const app = await this.get(id);
    if (!isWorkerPosition(app.position)) throw new BadRequestException({ message: 'Only Till operator and Marketing applications become workers', reason: 'not_worker_job' });
    if (app.status === 'approved') throw new BadRequestException({ message: 'This application is already approved', reason: 'approved' });
    if (app.status === 'rejected') throw new BadRequestException({ message: 'Move the application back to "New" before approving it', reason: 'rejected' });
    const worker = await this.db.transaction(async (tx) => {
      const w = await this.workers.createForApplication(tx, { userId: app.userId, applicationId: app.id, position: app.position, fullName: app.fullName });
      await tx
        .update(jobApplications)
        .set({ status: 'approved', decidedBy: admin.id, decidedAt: new Date(), updatedAt: new Date() })
        .where(eq(jobApplications.id, id));
      return w!;
    });
    await this.audit.record({ adminId: admin.id, action: 'jobs.approved_worker', entity: 'job_application', entityId: id, details: { workerId: worker.id, position: worker.position }, ip });
    await this.workers.welcome(app.userId, app.position);
    return { workerId: worker.id, code: worker.code, position: worker.position };
  }

  /* ---------- Staff accounts ---------- */

  private async createStaffRow(v: { email: string; fullName: string; role: 'staff' | 'admin' | 'viewer'; permissions: Record<string, 'view' | 'manage'>; password: string }) {
    const [taken] = await this.db.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.email, v.email));
    if (taken) throw new ConflictException({ message: 'An admin login already uses that email', reason: 'email_taken' });
    const [row] = await this.db
      .insert(adminUsers)
      .values({ email: v.email, fullName: v.fullName, role: v.role, permissions: v.role === 'staff' ? v.permissions : null, passwordHash: await hashPassword(v.password) })
      .returning({ id: adminUsers.id });
    return row!;
  }

  async staffList() {
    const rows = await this.db
      .select({
        id: adminUsers.id,
        email: adminUsers.email,
        fullName: adminUsers.fullName,
        role: adminUsers.role,
        permissions: adminUsers.permissions,
        active: adminUsers.active,
        lastLoginAt: adminUsers.lastLoginAt,
        createdAt: adminUsers.createdAt,
        applicationId: jobApplications.id,
      })
      .from(adminUsers)
      .leftJoin(jobApplications, eq(jobApplications.adminUserId, adminUsers.id))
      .orderBy(adminUsers.id);
    return { data: rows };
  }

  async staffCreate(v: z.infer<typeof staffCreateSchema>, admin: AdminIdentity, ip: string) {
    const password = v.password ?? tempPassword();
    const row = await this.createStaffRow({ ...v, password });
    await this.audit.record({ adminId: admin.id, action: 'staff.created', entity: 'admin_user', entityId: row.id, details: { email: v.email, role: v.role, permissions: v.permissions }, ip });
    return { id: row.id, email: v.email, temporaryPassword: v.password ? null : password };
  }

  private async editable(id: number, admin: AdminIdentity) {
    const [row] = await this.db.select().from(adminUsers).where(eq(adminUsers.id, id));
    if (!row) throw new NotFoundException('Staff member not found');
    if (row.id === admin.id) throw new ForbiddenException('You cannot change your own access here');
    if (row.role === 'owner') throw new ForbiddenException('Owner logins cannot be changed here');
    return row;
  }

  async staffUpdate(id: number, v: z.infer<typeof staffPatchSchema>, admin: AdminIdentity, ip: string) {
    const row = await this.editable(id, admin);
    const role = v.role ?? row.role;
    await this.db
      .update(adminUsers)
      .set({
        fullName: v.fullName ?? row.fullName,
        role,
        permissions: role === 'staff' ? (v.permissions ?? row.permissions ?? {}) : null,
        active: v.active ?? row.active,
        updatedAt: new Date(),
      })
      .where(eq(adminUsers.id, id));
    // A blocked or changed login takes effect at once: sign out its sessions.
    if (v.active === false || v.role !== undefined) await this.db.delete(adminSessions).where(eq(adminSessions.adminId, id));
    await this.audit.record({ adminId: admin.id, action: 'staff.updated', entity: 'admin_user', entityId: id, details: v, ip });
    return { ok: true };
  }

  async staffResetPassword(id: number, password: string | undefined, admin: AdminIdentity, ip: string) {
    await this.editable(id, admin);
    const next = password ?? tempPassword();
    await this.db.update(adminUsers).set({ passwordHash: await hashPassword(next), failedLogins: 0, lockedUntil: null, updatedAt: new Date() }).where(eq(adminUsers.id, id));
    await this.db.delete(adminSessions).where(eq(adminSessions.adminId, id));
    await this.audit.record({ adminId: admin.id, action: 'staff.password_reset', entity: 'admin_user', entityId: id, ip });
    return { temporaryPassword: password ? null : next };
  }
}

@Controller({ path: 'jobs', version: '1' })
@UseGuards(PlayerGuard)
export class JobsController {
  constructor(@Inject(JobsService) private readonly jobs: JobsService) {}

  @Get('me')
  mine(@CurrentPlayer() p: PlayerIdentity) {
    return this.jobs.mine(p.id);
  }

  @Post('files')
  @HttpCode(201)
  upload(@CurrentPlayer() p: PlayerIdentity, @Query('kind') kind: string, @Body() body: unknown) {
    return this.jobs.storeFile(p.id, kind, body);
  }

  @Post('apply')
  @HttpCode(201)
  apply(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown, @ClientIp() ip: string) {
    return this.jobs.apply(p, parse(jobApplicationSchema, body), ip);
  }
}

/** Job applications: only the owner (superadmin). */
@Controller('admin/jobs')
@UseGuards(AdminGuard)
@Roles('owner')
export class AdminJobsController {
  constructor(@Inject(JobsService) private readonly jobs: JobsService) {}

  @Get()
  list(@Query('status') status?: string, @Query('position') position?: string, @Query('q') q?: string, @Query('page') page?: string) {
    return this.jobs.list({ status, position: JOB_POSITIONS.some((x) => x.key === position) ? position : undefined, q: q?.slice(0, 60), page: Number(page) || 1 });
  }

  @Get('files/:fileId')
  async file(@Param('fileId') fileId: string, @Res() reply: FastifyReply, @Headers('accept') _accept?: string) {
    const f = await this.jobs.readFile(fileId);
    if (!f) throw new NotFoundException('File not found');
    return reply
      .header('content-type', f.mime)
      .header('content-disposition', `inline; filename="${fileId}${f.mime === 'application/pdf' ? '.pdf' : '.webp'}"`)
      .header('cache-control', 'private, no-store')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
      .send(f.data);
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.jobs.get(id);
  }

  @Post(':id/status')
  status(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.jobs.setStatus(id, parse(statusSchema, body), a, ip);
  }

  @Post(':id/note')
  note(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.jobs.saveNote(id, parse(noteSchema, body).note, a, ip);
  }

  @Post(':id/approve-worker')
  approveWorker(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.jobs.approveWorker(id, a, ip);
  }

  @Post(':id/approve')
  approve(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.jobs.approve(id, parse(approveSchema, body), a, ip);
  }
}

/** Staff logins and what each may do: only the owner. */
@Controller('admin/staff')
@UseGuards(AdminGuard)
@Roles('owner')
export class AdminStaffController {
  constructor(@Inject(JobsService) private readonly jobs: JobsService) {}

  @Get()
  list() {
    return this.jobs.staffList();
  }

  @Post()
  create(@Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.jobs.staffCreate(parse(staffCreateSchema, body), a, ip);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.jobs.staffUpdate(id, parse(staffPatchSchema, body), a, ip);
  }

  @Post(':id/password')
  password(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() a: AdminIdentity, @ClientIp() ip: string) {
    return this.jobs.staffResetPassword(id, parse(resetSchema, body).password, a, ip);
  }
}

@Module({
  imports: [AdminModule, AuthModule, NotificationsModule, WorkersModule],
  controllers: [JobsController, AdminJobsController, AdminStaffController],
  providers: [JobsService],
})
export class JobsModule {}

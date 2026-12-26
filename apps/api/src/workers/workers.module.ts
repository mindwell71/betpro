import { BadRequestException, Body, Controller, Get, Inject, Injectable, Logger, Module, NotFoundException, Param, ParseIntPipe, Post, Put, UseGuards } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { agents, and, appSettings, desc, eq, isNull, sql, users, workerEarnings, workers, type DbHandle } from '@betpro/db';
import {
  DEFAULT_WORKER_PLANS,
  formatUsd,
  isWorkerPosition,
  monthBounds,
  monthKey,
  nextTier,
  normalizePhone,
  previousMonthKey,
  tierReward,
  WORKER_METRICS,
  WORKER_POSITIONS,
  workerReleaseTimes,
  type WorkerMetric,
  type WorkerPlans,
  type WorkerPosition,
  type WorkerTarget,
} from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { parse } from '../common/validation';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { WalletModule } from '../wallet/wallet.module';
import { WalletService } from '../wallet/wallet.service';
import { NotificationsService } from '../notifications/notifications.service';

const PLANS_KEY = 'worker_plans';
type Tx = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

/**
 * Till operators and marketing workers. Fully automatic:
 * - applying for one of these jobs makes the player a worker at once, with their own link;
 * - customers who sign up through the link count for the worker;
 * - after each month the pay for every target (highest level reached) is worked out and locked;
 * - locked pay is paid into the worker's main balance every Monday at 08:00.
 */
@Injectable()
export class WorkersService {
  private readonly log = new Logger(WorkersService.name);
  private cache: { at: number; value: WorkerPlans } | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.handle.db;
  }
  private get tz() {
    return this.config.REPORTS_TIMEZONE;
  }

  /* ---------------- targets and pay levels ---------------- */

  async plans(): Promise<WorkerPlans> {
    if (this.cache && Date.now() - this.cache.at < 60_000) return this.cache.value;
    const [row] = await this.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, PLANS_KEY));
    const saved = row?.value as Partial<WorkerPlans> | undefined;
    const value: WorkerPlans = { till: saved?.till ?? DEFAULT_WORKER_PLANS.till, marketing: saved?.marketing ?? DEFAULT_WORKER_PLANS.marketing };
    this.cache = { at: Date.now(), value };
    return value;
  }

  async savePlans(value: WorkerPlans, adminId: number) {
    await this.db
      .insert(appSettings)
      .values({ key: PLANS_KEY, value, updatedByAdminId: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByAdminId: adminId, updatedAt: new Date() } });
    this.cache = null;
    return value;
  }

  /* ---------------- becoming a worker ---------------- */

  private async uniqueCode(tx: Tx | DbHandle['db']): Promise<string> {
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    for (let i = 0; i < 20; i++) {
      // 9 characters: agent codes have 8, so the two never clash.
      const code = Array.from({ length: 9 }, () => alphabet[randomInt(alphabet.length)]).join('');
      const [w] = await tx.select({ id: workers.id }).from(workers).where(eq(workers.code, code)).limit(1);
      const [a] = await tx.select({ id: agents.id }).from(agents).where(eq(agents.code, code)).limit(1);
      if (!w && !a) return code;
    }
    throw new BadRequestException('Could not make a link, please try again');
  }

  /** Called inside the job application's transaction. Returns the worker, or null if the job is not a worker job. */
  async createForApplication(tx: Tx, a: { userId: number; applicationId: number | null; position: string; fullName: string }) {
    if (!isWorkerPosition(a.position)) return null;
    const [existing] = await tx.select().from(workers).where(eq(workers.userId, a.userId)).limit(1);
    if (existing) {
      const [row] = await tx
        .update(workers)
        .set({ position: a.position, applicationId: a.applicationId, displayName: a.fullName, active: true, updatedAt: new Date() })
        .where(eq(workers.id, existing.id))
        .returning();
      return row!;
    }
    const [row] = await tx
      .insert(workers)
      .values({ userId: a.userId, applicationId: a.applicationId, position: a.position, displayName: a.fullName, code: await this.uniqueCode(tx) })
      .returning();
    return row!;
  }

  /** The owner adds a worker without an application: any registered player, found by phone number. */
  async addManually(input: { phone: string; position: string; name?: string }) {
    if (!isWorkerPosition(input.position)) throw new BadRequestException({ message: 'Choose Till operator or Marketing', reason: 'bad_position' });
    const parsed = normalizePhone(input.phone, 'ZW');
    if (!parsed) throw new BadRequestException({ message: 'Enter a valid phone number', reason: 'bad_phone' });
    const [player] = await this.db
      .select({ id: users.id, fullName: users.fullName, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.phone, parsed.e164))
      .limit(1);
    if (!player || player.deletedAt)
      throw new NotFoundException({ message: `No player account with ${parsed.e164}. Ask them to register on the website first, then add them here.`, reason: 'no_player' });
    const [already] = await this.db.select({ id: workers.id, active: workers.active, position: workers.position }).from(workers).where(eq(workers.userId, player.id)).limit(1);
    if (already?.active && already.position === input.position)
      throw new BadRequestException({ message: 'This player is already a worker in that job', reason: 'already_worker' });
    const name = input.name?.trim() || player.fullName || parsed.e164;
    const worker = await this.db.transaction((tx) => this.createForApplication(tx, { userId: player.id, applicationId: null, position: input.position, fullName: name }));
    await this.welcome(player.id, input.position);
    return { id: worker!.id, code: worker!.code, position: worker!.position, phone: parsed.e164, name };
  }

  async welcome(userId: number, position: WorkerPosition) {
    const label = WORKER_POSITIONS.find((p) => p.key === position)!.label.toLowerCase();
    await this.notifications.notifyUser(
      userId,
      'jobs',
      `You are now a BetProStar ${label}`,
      'Your link and your monthly targets are on your Worker dashboard. Your pay is worked out at the end of each month and paid into your balance on Monday.',
      '/worker',
    );
  }

  /* ---------------- counting ---------------- */

  /** A target's value for one worker in [from, to). */
  async value(workerId: number, t: Pick<WorkerTarget, 'metric' | 'minDepositCents'>, from: Date, to: Date): Promise<number> {
    const f = from.toISOString();
    const e = to.toISOString();
    const q = {
      // Customers who joined through the link and verified their phone in the month.
      signups: sql`select count(*) as v from users u where u.referred_by_worker_id = ${workerId} and u.phone_verified_at >= ${f} and u.phone_verified_at < ${e}`,
      // ...and whose deposits in the month reach the minimum.
      depositing_signups: sql`select count(*) as v from users u where u.referred_by_worker_id = ${workerId} and u.phone_verified_at >= ${f} and u.phone_verified_at < ${e}
        and (select coalesce(sum(le.amount_cents), 0) from ledger_entries le join ledger_transactions lt on lt.id = le.transaction_id
             join wallet_accounts w on w.id = le.account_id
             where w.user_id = u.id and w.kind = 'player' and lt.kind = 'deposit' and le.amount_cents > 0 and lt.created_at >= ${f} and lt.created_at < ${e}) >= ${Math.max(1, t.minDepositCents)}`,
      // Money the worker's customers deposited in the month.
      deposit_volume: sql`select coalesce(sum(le.amount_cents), 0) as v from ledger_entries le join ledger_transactions lt on lt.id = le.transaction_id
        join wallet_accounts w on w.id = le.account_id join users u on u.id = w.user_id
        where u.referred_by_worker_id = ${workerId} and w.kind = 'player' and lt.kind = 'deposit' and le.amount_cents > 0 and lt.created_at >= ${f} and lt.created_at < ${e}`,
    }[t.metric as WorkerMetric];
    const [row] = await this.db.execute<{ v: string }>(q);
    return Number(row?.v ?? 0);
  }

  private async progress(w: { id: number; position: string }, month: string) {
    const plans = await this.plans();
    const { from, to } = monthBounds(this.tz, month);
    const end = new Date(Math.min(to.getTime(), Date.now()));
    const targets = isWorkerPosition(w.position) ? plans[w.position] : [];
    return Promise.all(
      targets.map(async (t) => {
        const value = await this.value(w.id, t, from, end);
        const reached = tierReward(t.tiers, value);
        const next = nextTier(t.tiers, value);
        return {
          id: t.id,
          metric: t.metric,
          label: WORKER_METRICS.find((m) => m.key === t.metric)?.label ?? t.metric,
          minDepositCents: t.minDepositCents,
          tiers: [...t.tiers].sort((a, b) => a.target - b.target),
          value,
          level: reached.level,
          earnedCents: reached.rewardCents,
          next: next ? { target: next.target, rewardCents: next.rewardCents, toGo: next.target - value } : null,
        };
      }),
    );
  }

  /* ---------------- month end and Monday release ---------------- */

  /**
   * Worker job: once a month has ended, records every worker's pay for it (locked). Runs again
   * safely: each worker, month and target is recorded once.
   */
  async closeMonths(now = new Date()) {
    const month = previousMonthKey(monthKey(this.tz, now));
    const { from, to } = monthBounds(this.tz, month);
    const plans = await this.plans();
    const list = await this.db.select().from(workers).where(sql`${workers.createdAt} < ${to.toISOString()}`);
    let recorded = 0;
    for (const w of list) {
      if (!isWorkerPosition(w.position)) continue;
      for (const t of plans[w.position]) {
        const [done] = await this.db
          .select({ id: workerEarnings.id })
          .from(workerEarnings)
          .where(and(eq(workerEarnings.workerId, w.id), eq(workerEarnings.month, month), eq(workerEarnings.targetId, t.id)))
          .limit(1);
        if (done) continue;
        const value = await this.value(w.id, t, from, to);
        const r = tierReward(t.tiers, value);
        const [row] = await this.db
          .insert(workerEarnings)
          .values({ workerId: w.id, month, targetId: t.id, metric: t.metric, value, level: r.level, amountCents: r.rewardCents, createdAt: now })
          .onConflictDoNothing()
          .returning();
        if (row && r.rewardCents > 0) {
          recorded++;
          const { next } = workerReleaseTimes(this.tz, now);
          await this.notifications.notifyUser(
            w.userId,
            'jobs',
            `You earned ${formatUsd(r.rewardCents)} for ${month}`,
            `You reached level ${r.level} of a monthly target. The money is in your locked salary and is paid into your balance on ${next.toLocaleDateString('en-GB', { timeZone: this.tz, weekday: 'long', day: 'numeric', month: 'long' })} at 08:00.`,
            '/worker',
          );
        }
      }
    }
    return { month, recorded };
  }

  /** Worker job: pays locked salary recorded before the last Monday 08:00 into each worker's balance, once. */
  async releaseDue(now = new Date()) {
    const { last } = workerReleaseTimes(this.tz, now);
    const due = await this.db
      .select({ id: workerEarnings.id, workerId: workerEarnings.workerId, month: workerEarnings.month, amountCents: workerEarnings.amountCents, userId: workers.userId })
      .from(workerEarnings)
      .innerJoin(workers, eq(workers.id, workerEarnings.workerId))
      .where(and(isNull(workerEarnings.releasedAt), sql`${workerEarnings.amountCents} > 0`, sql`${workerEarnings.createdAt} < ${last.toISOString()}`));
    const byUser = new Map<number, number>();
    for (const e of due) {
      const paid = await this.db
        .transaction(async (tx) => {
          const reference = `worker-salary:${e.id}`;
          const [claimed] = await tx
            .update(workerEarnings)
            .set({ releasedAt: now, reference })
            .where(and(eq(workerEarnings.id, e.id), isNull(workerEarnings.releasedAt)))
            .returning({ id: workerEarnings.id });
          if (!claimed) return 0;
          await this.wallet.post(tx, {
            kind: 'worker_salary',
            reference,
            description: `Worker salary for ${e.month}`,
            legs: [
              { accountId: await this.wallet.systemAccountId('house', tx), amountCents: -e.amountCents },
              { accountId: await this.wallet.playerAccountId(e.userId, tx), amountCents: e.amountCents },
            ],
          });
          return e.amountCents;
        })
        .catch((err: unknown) => {
          this.log.warn(`Worker salary ${e.id} not paid: ${String(err)}`);
          return 0;
        });
      if (paid > 0) byUser.set(e.userId, (byUser.get(e.userId) ?? 0) + paid);
    }
    for (const [userId, cents] of byUser) {
      await this.notifications.notifyUser(userId, 'jobs', 'Your salary was paid', `${formatUsd(cents)} is now in your main balance. You can withdraw it.`, '/wallet');
    }
    return { workers: byUser.size, cents: [...byUser.values()].reduce((a, b) => a + b, 0) };
  }

  /* ---------------- views ---------------- */

  async forUser(userId: number) {
    const [w] = await this.db.select().from(workers).where(eq(workers.userId, userId)).limit(1);
    return w ?? null;
  }

  async dashboard(userId: number, now = new Date()) {
    const w = await this.forUser(userId);
    if (!w) throw new NotFoundException({ message: 'You are not a BetProStar worker', reason: 'not_worker' });
    const month = monthKey(this.tz, now);
    const { next } = workerReleaseTimes(this.tz, now);
    const history = await this.db.select().from(workerEarnings).where(eq(workerEarnings.workerId, w.id)).orderBy(desc(workerEarnings.month), workerEarnings.id).limit(60);
    const [totals] = await this.db.execute<{ locked: string; paid: string; customers: string }>(sql`
      select
        coalesce((select sum(amount_cents) from worker_earnings where worker_id = ${w.id} and released_at is null), 0) as locked,
        coalesce((select sum(amount_cents) from worker_earnings where worker_id = ${w.id} and released_at is not null), 0) as paid,
        (select count(*) from users where referred_by_worker_id = ${w.id} and phone_verified_at is not null) as customers`);
    const targets = await this.progress(w, month);
    return {
      worker: { position: w.position, positionLabel: WORKER_POSITIONS.find((p) => p.key === w.position)?.label ?? w.position, displayName: w.displayName, code: w.code, active: w.active, since: w.createdAt.toISOString() },
      month,
      monthEndsAt: monthBounds(this.tz, month).to.toISOString(),
      targets,
      thisMonthCents: targets.reduce((a, t) => a + t.earnedCents, 0),
      lockedCents: Number(totals!.locked),
      paidCents: Number(totals!.paid),
      customers: Number(totals!.customers),
      nextReleaseAt: next.toISOString(),
      history: history.map((h) => ({
        id: h.id,
        month: h.month,
        label: WORKER_METRICS.find((m) => m.key === h.metric)?.label ?? h.metric,
        metric: h.metric,
        value: h.value,
        level: h.level,
        amountCents: h.amountCents,
        releasedAt: h.releasedAt?.toISOString() ?? null,
      })),
    };
  }

  async adminList(now = new Date()) {
    const month = monthKey(this.tz, now);
    const rows = await this.db
      .select({ w: workers, phone: users.phone })
      .from(workers)
      .innerJoin(users, eq(users.id, workers.userId))
      .orderBy(desc(workers.id));
    const out = [];
    for (const r of rows) {
      const targets = await this.progress(r.w, month);
      const [t] = await this.db.execute<{ locked: string; paid: string; customers: string }>(sql`
        select
          coalesce((select sum(amount_cents) from worker_earnings where worker_id = ${r.w.id} and released_at is null), 0) as locked,
          coalesce((select sum(amount_cents) from worker_earnings where worker_id = ${r.w.id} and released_at is not null), 0) as paid,
          (select count(*) from users where referred_by_worker_id = ${r.w.id} and phone_verified_at is not null) as customers`);
      out.push({
        id: r.w.id,
        userId: r.w.userId,
        phone: r.phone,
        displayName: r.w.displayName,
        position: r.w.position,
        code: r.w.code,
        active: r.w.active,
        since: r.w.createdAt.toISOString(),
        customers: Number(t!.customers),
        lockedCents: Number(t!.locked),
        paidCents: Number(t!.paid),
        thisMonthCents: targets.reduce((a, x) => a + x.earnedCents, 0),
        targets: targets.map((x) => ({ id: x.id, label: x.label, metric: x.metric, value: x.value, level: x.level, levels: x.tiers.length, earnedCents: x.earnedCents })),
      });
    }
    return { month, workers: out };
  }

  async setActive(id: number, active: boolean) {
    const [row] = await this.db.update(workers).set({ active, updatedAt: new Date() }).where(eq(workers.id, id)).returning();
    if (!row) throw new NotFoundException('Worker not found');
    return { ok: true, active: row.active };
  }
}

const tierSchema = z.object({ target: z.number().int().min(1).max(1_000_000_000), rewardCents: z.number().int().min(0).max(100_000_000) });
const targetSchema = z.object({
  id: z.string().trim().min(1).max(40).regex(/^[a-z0-9-]+$/),
  metric: z.enum(['signups', 'depositing_signups', 'deposit_volume']),
  minDepositCents: z.number().int().min(0).max(100_000_000).default(0),
  tiers: z.array(tierSchema).min(1).max(10),
});
const plansSchema = z
  .object({ till: z.array(targetSchema).max(10), marketing: z.array(targetSchema).max(10) })
  .superRefine((p, ctx) => {
    for (const pos of ['till', 'marketing'] as const) {
      const ids = p[pos].map((t) => t.id);
      if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'Each target needs its own id', path: [pos] });
      for (const t of p[pos]) {
        const targets = t.tiers.map((x) => x.target);
        if (new Set(targets).size !== targets.length) ctx.addIssue({ code: 'custom', message: 'Two levels of one target have the same goal', path: [pos] });
      }
    }
  });

@Controller({ path: 'worker', version: '1' })
@UseGuards(PlayerGuard)
export class PlayerWorkerController {
  constructor(@Inject(WorkersService) private readonly svc: WorkersService) {}

  @Get()
  dashboard(@CurrentPlayer() p: PlayerIdentity) {
    return this.svc.dashboard(p.id);
  }
}

/** Workers and their targets: only the owner. */
@Controller('admin/workers')
@UseGuards(AdminGuard)
@Roles('owner')
export class AdminWorkersController {
  constructor(
    @Inject(WorkersService) private readonly svc: WorkersService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    return this.svc.adminList();
  }

  @Get('plans')
  async plans() {
    return { plans: await this.svc.plans(), metrics: WORKER_METRICS, positions: WORKER_POSITIONS };
  }

  @Put('plans')
  async savePlans(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const plans = parse(plansSchema, body);
    await this.svc.savePlans(plans, admin.id);
    await this.audit.record({ adminId: admin.id, action: 'workers.plans', entity: 'settings', entityId: 0, details: plans, ip });
    return { plans };
  }

  @Post()
  async add(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const input = parse(z.object({ phone: z.string().trim().min(4).max(40), position: z.string(), name: z.string().trim().max(120).optional() }), body);
    const r = await this.svc.addManually(input);
    await this.audit.record({ adminId: admin.id, action: 'workers.add', entity: 'worker', entityId: r.id, details: { phone: r.phone, position: r.position }, ip });
    return r;
  }

  @Post(':id/active')
  async active(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { active } = parse(z.object({ active: z.boolean() }), body);
    const r = await this.svc.setActive(id, active);
    await this.audit.record({ adminId: admin.id, action: active ? 'workers.activate' : 'workers.deactivate', entity: 'worker', entityId: id, ip });
    return r;
  }
}

@Module({
  imports: [AuthModule, AdminModule, WalletModule],
  providers: [WorkersService],
  controllers: [PlayerWorkerController, AdminWorkersController],
  exports: [WorkersService],
})
export class WorkersModule {}

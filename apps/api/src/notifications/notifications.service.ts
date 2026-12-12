import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, gt, isNull, notifications, or, pushSubscriptions, sql, users, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { PUSH_SENDER, type PushPayload, type PushSender } from './push';

/** Broadcasts stay visible to players who joined up to this long after they were sent. */
const BROADCAST_LOOKBACK = "interval '30 days'";
const CONCURRENCY = 25;

export interface NewNotification {
  userId: number | null;
  kind: string;
  title: string;
  body: string;
  url?: string | null;
  push: boolean;
  adminId?: number | null;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(PUSH_SENDER) private readonly push: PushSender,
  ) {}

  private get db() {
    return this.handle.db;
  }

  get pushEnabled() {
    return this.push.enabled;
  }
  get pushPublicKey() {
    return this.push.publicKey;
  }

  /**
   * Saves a notification and (optionally) starts sending it as a push notification.
   * `delivery` resolves when sending is finished; callers normally don't wait for it.
   */
  async create(n: NewNotification) {
    const [row] = await this.db
      .insert(notifications)
      .values({ userId: n.userId, kind: n.kind, title: n.title, body: n.body, url: n.url ?? null, createdByAdminId: n.adminId ?? null, pushRequested: n.push && this.push.enabled })
      .returning();
    const delivery = n.push && this.push.enabled ? this.deliver(row!.id, n.userId, { title: n.title, body: n.body, url: n.url ?? '/notifications', tag: `n${row!.id}` }) : Promise.resolve({ sent: 0, failed: 0 });
    delivery.catch((err) => this.logger.error(`Push for notification ${row!.id} failed: ${err instanceof Error ? err.message : err}`));
    return { notification: row!, delivery };
  }

  /** A personal notification about the player's own money or bets. Never throws. */
  async notifyUser(userId: number, kind: string, title: string, body: string, url: string) {
    try {
      return await this.create({ userId, kind, title, body, url, push: true });
    } catch (err) {
      this.logger.warn(`Could not notify user ${userId}: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }

  /** Push a payload to some players' devices without saving a notification (used by chat). */
  async pushToUsers(userIds: number[], payload: PushPayload) {
    if (!this.push.enabled || userIds.length === 0) return { sent: 0, failed: 0 };
    const subs = await this.db.select().from(pushSubscriptions).where(sql`${pushSubscriptions.userId} = any(${sql.raw(`array[${userIds.map((i) => Number(i)).join(',')}]::int[]`)})`);
    return this.sendAll(subs, payload);
  }

  private async deliver(notificationId: number, userId: number | null, payload: PushPayload) {
    let sent = 0;
    let failed = 0;
    let lastId = 0;
    // Page through subscriptions so a broadcast to many players never loads them all at once.
    for (;;) {
      const subs = await this.db
        .select()
        .from(pushSubscriptions)
        .where(and(gt(pushSubscriptions.id, lastId), userId === null ? undefined : eq(pushSubscriptions.userId, userId)))
        .orderBy(pushSubscriptions.id)
        .limit(500);
      if (subs.length === 0) break;
      lastId = subs.at(-1)!.id;
      const r = await this.sendAll(subs, payload);
      sent += r.sent;
      failed += r.failed;
    }
    await this.db.update(notifications).set({ pushSent: sent, pushFailed: failed }).where(eq(notifications.id, notificationId));
    return { sent, failed };
  }

  private async sendAll(subs: (typeof pushSubscriptions.$inferSelect)[], payload: PushPayload) {
    let sent = 0;
    let failed = 0;
    const queue = [...subs];
    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        const r = await this.push.send(s, payload);
        if (r === 'ok') {
          sent++;
          await this.db.update(pushSubscriptions).set({ lastSuccessAt: new Date(), failureCount: 0 }).where(eq(pushSubscriptions.id, s.id));
        } else {
          failed++;
          if (r === 'gone' || s.failureCount + 1 >= 5) await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
          else await this.db.update(pushSubscriptions).set({ failureCount: s.failureCount + 1 }).where(eq(pushSubscriptions.id, s.id));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, subs.length) }, worker));
    return { sent, failed };
  }

  /* ---------------- player side ---------------- */

  private visibleTo(userId: number) {
    return or(
      eq(notifications.userId, userId),
      and(isNull(notifications.userId), sql`${notifications.createdAt} >= (select u.created_at - ${sql.raw(BROADCAST_LOOKBACK)} from users u where u.id = ${userId})`),
    );
  }

  async list(userId: number, page: number, pageSize: number) {
    const [u] = await this.db.select({ readAt: users.notificationsReadAt }).from(users).where(eq(users.id, userId));
    const readAt = u?.readAt ?? null;
    const [rows, [total]] = await Promise.all([
      this.db
        .select({ id: notifications.id, kind: notifications.kind, title: notifications.title, body: notifications.body, url: notifications.url, createdAt: notifications.createdAt })
        .from(notifications)
        .where(this.visibleTo(userId))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(notifications).where(this.visibleTo(userId)),
    ]);
    return {
      data: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), unread: readAt === null || r.createdAt > readAt })),
      total: Number(total!.n),
      page,
      pageSize,
      unread: await this.unreadCount(userId),
    };
  }

  async unreadCount(userId: number): Promise<number> {
    const [r] = await this.db
      .select({ n: count() })
      .from(notifications)
      .where(and(this.visibleTo(userId), sql`${notifications.createdAt} > coalesce((select u.notifications_read_at from users u where u.id = ${userId}), '-infinity'::timestamptz)`));
    return Number(r!.n);
  }

  async markRead(userId: number) {
    await this.db.update(users).set({ notificationsReadAt: new Date() }).where(eq(users.id, userId));
  }

  async subscribe(userId: number, s: { endpoint: string; p256dh: string; auth: string; userAgent?: string | null }) {
    // An endpoint belongs to one browser: if another player logs in on it, it moves to them.
    await this.db
      .insert(pushSubscriptions)
      .values({ userId, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, userAgent: s.userAgent?.slice(0, 300) ?? null })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: s.p256dh, auth: s.auth, failureCount: 0 } });
  }

  async unsubscribe(userId: number, endpoint: string) {
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  async devices(userId: number) {
    const [r] = await this.db.select({ n: count() }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    return Number(r!.n);
  }

  /* ---------------- admin side ---------------- */

  /** Delete a message sent to all players: it disappears from every player's Notifications page. */
  async deleteBroadcast(id: number) {
    const [row] = await this.db.delete(notifications).where(and(eq(notifications.id, id), isNull(notifications.userId))).returning({ id: notifications.id, title: notifications.title });
    if (!row) throw new NotFoundException('Message not found');
    return row;
  }

  async broadcasts(page: number, pageSize: number) {
    const where = isNull(notifications.userId);
    const [rows, [total], [subs]] = await Promise.all([
      this.db.select().from(notifications).where(where).orderBy(desc(notifications.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
      this.db.select({ n: count() }).from(notifications).where(where),
      this.db.select({ devices: count(), players: sql<number>`count(distinct ${pushSubscriptions.userId})::int` }).from(pushSubscriptions),
    ]);
    return {
      data: rows.map((r) => ({ id: r.id, title: r.title, body: r.body, url: r.url, pushRequested: r.pushRequested, pushSent: r.pushSent, pushFailed: r.pushFailed, createdAt: r.createdAt.toISOString() })),
      total: Number(total!.n),
      page,
      pageSize,
      pushEnabled: this.push.enabled,
      devices: Number(subs!.devices),
      playersWithPush: Number(subs!.players),
    };
  }
}

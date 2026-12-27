import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  alias,
  and,
  chatBlocks,
  chatConversations,
  chatImages,
  chatMessages,
  chatReads,
  chatReports,
  desc,
  eq,
  isNull,
  lt,
  or,
  sql,
  users,
  type DbHandle,
} from '@betpro/db';
import { CHAT_MAX_LENGTH, chatDisplayName, cleanChatText, STAFF_DISPLAY_NAME } from '@betpro/shared';
import { DB } from '../db/db.module';
import { APP_CONFIG, type AppConfig } from '../config';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatBus } from './chat-bus';
import { ChatImages } from './chat-images';

/** How the AI assistant's messages are signed, so players know they are talking to an AI. */
export const ASSISTANT_DISPLAY_NAME = 'BetProStar Assistant (AI)';

export type ChatKind = 'group' | 'direct' | 'support';
type Conversation = typeof chatConversations.$inferSelect;
type MessageRow = typeof chatMessages.$inferSelect & {
  senderName: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  replyBody?: string | null;
  replyImageId?: string | null;
  replyDeletedAt?: Date | null;
  replySenderUserId?: number | null;
  replySenderAdminId?: number | null;
  /** null when the replied-to message no longer exists. */
  replyFromAssistant?: boolean | null;
  replySenderName?: string | null;
};

/** Limits that keep the chat usable and stop flooding. */
const LIMITS = { perMinute: 15, perDay: 500, imagesPerHour: 15 };
const PAGE = 40;

export interface ChatSender {
  userId?: number;
  adminId?: number;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger('Chat');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ChatBus) private readonly bus: ChatBus,
    @Inject(ChatImages) private readonly images: ChatImages,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** The AI support assistant, told when a player writes in their support chat. */
  private assistant: ((conversationId: number) => void) | null = null;
  setAssistant(fn: (conversationId: number) => void) {
    this.assistant = fn;
  }

  /* ---------------- conversations ---------------- */

  /** The one group room (created on first use; an advisory lock stops two being created). */
  async groupConversation(): Promise<Conversation> {
    const [existing] = await this.db.select().from(chatConversations).where(eq(chatConversations.kind, 'group')).orderBy(chatConversations.id).limit(1);
    if (existing) return existing;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('betpro_chat_group'))`);
      const [again] = await tx.select().from(chatConversations).where(eq(chatConversations.kind, 'group')).limit(1);
      if (again) return again;
      const [row] = await tx.insert(chatConversations).values({ kind: 'group' }).returning();
      return row!;
    });
  }

  playerExists(userId: number) {
    return this.db.select({ id: users.id }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
  }

  async supportConversation(userId: number): Promise<Conversation> {
    await this.db.insert(chatConversations).values({ kind: 'support', supportUserId: userId, supportStatus: 'open' }).onConflictDoNothing();
    const [row] = await this.db.select().from(chatConversations).where(eq(chatConversations.supportUserId, userId));
    return row!;
  }

  /** A private chat with another player. Refused if either has blocked the other. */
  async directConversation(meId: number, otherId: number): Promise<Conversation> {
    if (meId === otherId) throw new BadRequestException({ message: 'You cannot message yourself', reason: 'self' });
    const [other] = await this.db.select({ id: users.id, status: users.status, banned: users.chatBanned }).from(users).where(eq(users.id, otherId));
    if (!other || other.status !== 'active') throw new NotFoundException({ message: 'This player is not available', reason: 'no_player' });
    if (await this.blockedEitherWay(meId, otherId)) throw new ForbiddenException({ message: 'You cannot message this player', reason: 'blocked' });
    const [a, b] = meId < otherId ? [meId, otherId] : [otherId, meId];
    await this.db.insert(chatConversations).values({ kind: 'direct', userAId: a, userBId: b }).onConflictDoNothing();
    const [row] = await this.db.select().from(chatConversations).where(and(eq(chatConversations.userAId, a), eq(chatConversations.userBId, b)));
    return row!;
  }

  async conversation(id: number): Promise<Conversation> {
    const [c] = await this.db.select().from(chatConversations).where(eq(chatConversations.id, id));
    if (!c) throw new NotFoundException('Chat not found');
    return c;
  }

  /** Throws unless the player may read this conversation. */
  async requireMember(c: Conversation, userId: number) {
    const ok = c.kind === 'group' || (c.kind === 'direct' && (c.userAId === userId || c.userBId === userId)) || (c.kind === 'support' && c.supportUserId === userId);
    if (!ok) throw new NotFoundException('Chat not found');
  }

  private participants(c: Conversation): number[] {
    if (c.kind === 'direct') return [c.userAId!, c.userBId!];
    if (c.kind === 'support') return [c.supportUserId!];
    return this.bus.onlineUserIds();
  }

  async displayNameOf(userId: number) {
    const [u] = await this.db.select({ fullName: users.fullName }).from(users).where(eq(users.id, userId));
    return chatDisplayName(u?.fullName, userId);
  }

  /* ---------------- blocks ---------------- */

  private async blockedEitherWay(a: number, b: number) {
    const rows = await this.db
      .select({ x: chatBlocks.blockerId })
      .from(chatBlocks)
      .where(or(and(eq(chatBlocks.blockerId, a), eq(chatBlocks.blockedId, b)), and(eq(chatBlocks.blockerId, b), eq(chatBlocks.blockedId, a))));
    return rows.length > 0;
  }

  async block(meId: number, otherId: number) {
    if (meId === otherId) throw new BadRequestException({ message: 'You cannot block yourself', reason: 'self' });
    await this.db.insert(chatBlocks).values({ blockerId: meId, blockedId: otherId }).onConflictDoNothing();
  }

  async unblock(meId: number, otherId: number) {
    await this.db.delete(chatBlocks).where(and(eq(chatBlocks.blockerId, meId), eq(chatBlocks.blockedId, otherId)));
  }

  async blocks(meId: number) {
    const rows = await this.db
      .select({ id: users.id, fullName: users.fullName })
      .from(chatBlocks)
      .innerJoin(users, eq(users.id, chatBlocks.blockedId))
      .where(eq(chatBlocks.blockerId, meId));
    return rows.map((r) => ({ userId: r.id, displayName: chatDisplayName(r.fullName, r.id) }));
  }

  /* ---------------- messages ---------------- */

  private messageQuery() {
    const reply = alias(chatMessages, 'reply');
    const replyUser = alias(users, 'reply_user');
    return this.db
      .select({
        id: chatMessages.id,
        conversationId: chatMessages.conversationId,
        senderUserId: chatMessages.senderUserId,
        senderAdminId: chatMessages.senderAdminId,
        body: chatMessages.body,
        imageId: chatMessages.imageId,
        deletedAt: chatMessages.deletedAt,
        deletedByAdminId: chatMessages.deletedByAdminId,
        fromAssistant: chatMessages.fromAssistant,
        createdAt: chatMessages.createdAt,
        senderName: users.fullName,
        imageWidth: chatImages.width,
        imageHeight: chatImages.height,
        // The message this one replies to.
        replyToId: chatMessages.replyToId,
        replyBody: reply.body,
        replyImageId: reply.imageId,
        replyDeletedAt: reply.deletedAt,
        replySenderUserId: reply.senderUserId,
        replySenderAdminId: reply.senderAdminId,
        replyFromAssistant: reply.fromAssistant,
        replySenderName: replyUser.fullName,
      })
      .from(chatMessages)
      .leftJoin(users, eq(users.id, chatMessages.senderUserId))
      .leftJoin(chatImages, eq(chatImages.id, chatMessages.imageId))
      .leftJoin(reply, eq(reply.id, chatMessages.replyToId))
      .leftJoin(replyUser, eq(replyUser.id, reply.senderUserId));
  }

  /** The quoted message shown above a reply (a short preview; removed messages show as removed). */
  private quoteOf(m: MessageRow) {
    if (m.replyToId === null) return null;
    if (m.replyFromAssistant === null || m.replyFromAssistant === undefined) {
      return { id: m.replyToId, senderName: '', text: 'Message no longer available', hasImage: false, removed: true };
    }
    const removed = Boolean(m.replyDeletedAt);
    const staff = Boolean(m.replySenderAdminId) || !m.replySenderUserId;
    const senderName = staff ? (m.replyFromAssistant ? ASSISTANT_DISPLAY_NAME : STAFF_DISPLAY_NAME) : chatDisplayName(m.replySenderName, m.replySenderUserId ?? 0);
    const body = m.replyBody ?? '';
    return {
      id: m.replyToId,
      senderName,
      senderUserId: staff ? null : (m.replySenderUserId ?? null),
      text: removed ? 'This message was removed' : body ? (body.length > 120 ? `${body.slice(0, 117)}…` : body) : '📷 Picture',
      hasImage: !removed && m.replyImageId !== null,
      removed,
    };
  }

  /** What players see. Staff show as "BetProStar Support"; removed messages lose their content. */
  serialize(m: MessageRow, viewerUserId: number | null) {
    const removed = m.deletedAt !== null;
    return {
      id: m.id,
      conversationId: m.conversationId,
      sender: m.senderAdminId !== null || m.senderUserId === null ? { kind: 'staff' as const, userId: null, displayName: m.fromAssistant ? ASSISTANT_DISPLAY_NAME : STAFF_DISPLAY_NAME, assistant: m.fromAssistant } : { kind: 'player' as const, userId: m.senderUserId, displayName: chatDisplayName(m.senderName, m.senderUserId) },
      body: removed ? null : m.body,
      image: removed || !m.imageId ? null : { id: m.imageId, width: m.imageWidth ?? 0, height: m.imageHeight ?? 0 },
      removed,
      mine: viewerUserId !== null && m.senderUserId === viewerUserId,
      replyTo: removed ? null : this.quoteOf(m),
      createdAt: m.createdAt.toISOString(),
    };
  }

  /** Newest first in the database; returned oldest → newest for display. */
  async messages(c: Conversation, viewerUserId: number | null, before: number | null, limit = PAGE) {
    const hideBlocked =
      c.kind === 'group' && viewerUserId !== null
        ? sql`not exists (select 1 from chat_blocks b where b.blocker_id = ${viewerUserId} and b.blocked_id = ${chatMessages.senderUserId})`
        : undefined;
    const rows = await this.messageQuery()
      .where(and(eq(chatMessages.conversationId, c.id), before ? lt(chatMessages.id, before) : undefined, hideBlocked))
      .orderBy(desc(chatMessages.id))
      .limit(limit + 1);
    const hasMore = rows.length > limit;
    return { data: rows.slice(0, limit).reverse().map((m) => this.serialize(m, viewerUserId)), hasMore };
  }

  /** Can this player write? Returns the reason if not. */
  /** Muting and bans apply to the group and private chats; support always stays reachable. */
  async writeProblem(userId: number, kind: ChatKind = 'group'): Promise<string | null> {
    const [u] = await this.db.select({ status: users.status, banned: users.chatBanned, mutedUntil: users.chatMutedUntil, verified: users.phoneVerifiedAt }).from(users).where(eq(users.id, userId));
    if (!u || u.status !== 'active' || !u.verified) return 'Only verified players can chat.';
    if (kind === 'support') return null;
    if (u.banned) return 'You can no longer send chat messages. Contact support if you think this is a mistake.';
    if (u.mutedUntil && u.mutedUntil > new Date()) return `You can send messages again after ${u.mutedUntil.toISOString().slice(0, 16).replace('T', ' ')} UTC.`;
    return null;
  }

  private async enforceRate(userId: number, withImage: boolean) {
    const [r] = await this.db.execute<{ minute: number; day: number; images: number }>(sql`
      select
        count(*) filter (where created_at > now() - interval '1 minute')::int as minute,
        count(*)::int as day,
        count(*) filter (where image_id is not null and created_at > now() - interval '1 hour')::int as images
      from chat_messages where sender_user_id = ${userId} and created_at > now() - interval '1 day'`);
    const tooMany = () => new HttpException({ message: 'You are sending messages too quickly. Please wait a moment.', reason: 'chat_rate_limited' }, HttpStatus.TOO_MANY_REQUESTS);
    if (r!.minute >= LIMITS.perMinute || r!.day >= LIMITS.perDay) throw tooMany();
    if (withImage && r!.images >= LIMITS.imagesPerHour) throw new HttpException({ message: 'You have sent a lot of pictures. Please wait a while.', reason: 'chat_image_rate_limited' }, HttpStatus.TOO_MANY_REQUESTS);
  }

  /** Saves a picture for a conversation; the picture is attached when the message is sent. */
  async uploadImage(c: Conversation, sender: ChatSender, data: Buffer) {
    if (sender.userId) {
      const problem = await this.writeProblem(sender.userId, c.kind);
      if (problem) throw new ForbiddenException({ message: problem, reason: 'chat_not_allowed' });
      await this.enforceRate(sender.userId, true);
    }
    const img = await this.images.process(data);
    await this.db.insert(chatImages).values({ id: img.id, conversationId: c.id, uploaderUserId: sender.userId ?? null, uploaderAdminId: sender.adminId ?? null, width: img.width, height: img.height, bytes: img.data.length });
    return { imageId: img.id, width: img.width, height: img.height };
  }

  async send(c: Conversation, sender: ChatSender, input: { body?: string | null; imageId?: string | null; replyToId?: number | null }) {
    const body = input.body ? cleanChatText(input.body) : '';
    if (!body && !input.imageId) throw new BadRequestException({ message: 'Write a message or add a picture', reason: 'empty' });
    if (body.length > CHAT_MAX_LENGTH) throw new BadRequestException({ message: `Messages can be up to ${CHAT_MAX_LENGTH} characters`, reason: 'too_long' });
    if (sender.userId) {
      const problem = await this.writeProblem(sender.userId, c.kind);
      if (problem) throw new ForbiddenException({ message: problem, reason: 'chat_not_allowed' });
      if (c.kind === 'direct') {
        const other = c.userAId === sender.userId ? c.userBId! : c.userAId!;
        if (await this.blockedEitherWay(sender.userId, other)) throw new ForbiddenException({ message: 'You cannot message this player', reason: 'blocked' });
      }
      await this.enforceRate(sender.userId, Boolean(input.imageId));
    }
    if (input.imageId) {
      // The picture must have been uploaded to this chat by this sender and not used yet.
      const [img] = await this.db
        .select({ id: chatImages.id })
        .from(chatImages)
        .where(
          and(
            eq(chatImages.id, input.imageId),
            eq(chatImages.conversationId, c.id),
            sender.userId ? eq(chatImages.uploaderUserId, sender.userId) : eq(chatImages.uploaderAdminId, sender.adminId!),
            sql`not exists (select 1 from chat_messages m where m.image_id = ${input.imageId})`,
          ),
        );
      if (!img) throw new BadRequestException({ message: 'That picture could not be attached. Please add it again.', reason: 'bad_image_id' });
    }
    // A reply must point to a message in the same chat that is still there.
    let replyToId: number | null = null;
    if (input.replyToId) {
      const [orig] = await this.db
        .select({ id: chatMessages.id })
        .from(chatMessages)
        .where(and(eq(chatMessages.id, input.replyToId), eq(chatMessages.conversationId, c.id), isNull(chatMessages.deletedAt)));
      if (!orig) throw new BadRequestException({ message: 'The message you are replying to is no longer available', reason: 'bad_reply' });
      replyToId = orig.id;
    }
    const [row] = await this.db
      .insert(chatMessages)
      .values({ conversationId: c.id, senderUserId: sender.userId ?? null, senderAdminId: sender.adminId ?? null, body: body || null, imageId: input.imageId ?? null, replyToId })
      .returning({ id: chatMessages.id });
    await this.db
      .update(chatConversations)
      .set({ lastMessageAt: new Date(), ...(c.kind === 'support' ? { supportStatus: 'open' } : {}) })
      .where(eq(chatConversations.id, c.id));
    if (sender.userId) await this.markRead(c.id, sender.userId, row!.id);
    // A person from the team answered: the AI assistant stays quiet in this chat until it is closed.
    if (sender.adminId && c.kind === 'support') await this.db.update(chatConversations).set({ staffReadMessageId: row!.id, assistantPausedAt: new Date() }).where(eq(chatConversations.id, c.id));

    const [full] = await this.messageQuery().where(eq(chatMessages.id, row!.id));
    await this.fanOut(c, full!, sender);
    if (c.kind === 'support' && sender.userId && this.assistant) this.assistant(c.id);
    return this.serialize(full!, sender.userId ?? null);
  }

  /** A message from the AI support assistant in a player's support chat. */
  async sendAssistant(c: Conversation, text: string) {
    const body = cleanChatText(text).slice(0, CHAT_MAX_LENGTH);
    if (!body) return null;
    const [row] = await this.db.insert(chatMessages).values({ conversationId: c.id, body, fromAssistant: true }).returning({ id: chatMessages.id });
    await this.db.update(chatConversations).set({ lastMessageAt: new Date() }).where(eq(chatConversations.id, c.id));
    const [full] = await this.messageQuery().where(eq(chatMessages.id, row!.id));
    await this.fanOut(c, full!, {});
    return this.serialize(full!, null);
  }

  /** Live delivery to open tabs, then push notifications to people who aren't online. */
  private async fanOut(c: Conversation, m: MessageRow, sender: ChatSender) {
    const blockers = new Set<number>();
    if (c.kind === 'group' && sender.userId) {
      const rows = await this.db.select({ id: chatBlocks.blockerId }).from(chatBlocks).where(eq(chatBlocks.blockedId, sender.userId));
      rows.forEach((r) => blockers.add(r.id));
    }
    this.bus.emit(this.participants(c), (uid) => (blockers.has(uid) ? null : { type: 'message', conversationId: c.id, kind: c.kind, message: this.serialize(m, uid) }));

    const name = m.fromAssistant ? ASSISTANT_DISPLAY_NAME : m.senderAdminId ? STAFF_DISPLAY_NAME : chatDisplayName(m.senderName, m.senderUserId ?? 0);
    const preview = m.body ? (m.body.length > 120 ? `${m.body.slice(0, 117)}…` : m.body) : '📷 Picture';
    try {
      if (c.kind === 'direct') {
        const to = c.userAId === sender.userId ? c.userBId! : c.userAId!;
        if (!this.bus.isOnline(to)) await this.notifications.pushToUsers([to], { title: name, body: preview, url: `/chat/messages/${c.id}`, tag: `chat-${c.id}` });
      } else if (c.kind === 'support' && !sender.userId) {
        const to = c.supportUserId!;
        if (!this.bus.isOnline(to)) await this.notifications.pushToUsers([to], { title: name, body: preview, url: '/chat/support', tag: 'chat-support' });
      } else if (c.kind === 'group' && sender.userId) {
        await this.groupPush(sender.userId, `${name}: ${preview}`, [...blockers]);
      }
    } catch (err) {
      this.logger.warn(`Chat push failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * Group chat push, grouped: each player gets at most one every CHAT_GROUP_PUSH_MINUTES, only
   * if they have notifications on, aren't online right now, kept group notifications on and
   * haven't blocked the sender.
   */
  private async groupPush(senderId: number, text: string, blockers: number[]) {
    const skip = [senderId, ...blockers, ...this.bus.onlineUserIds()].map((n) => Number(n));
    const rows = await this.db.execute<{ id: number }>(sql`
      update users set chat_last_group_push_at = now()
      where status = 'active' and chat_group_push and not chat_banned
        and (chat_last_group_push_at is null or chat_last_group_push_at < now() - make_interval(mins => ${this.config.CHAT_GROUP_PUSH_MINUTES}))
        and id <> all(${sql.raw(`array[${skip.join(',') || '0'}]::int[]`)})
        and exists (select 1 from push_subscriptions s where s.user_id = users.id)
      returning id`);
    const ids = rows.map((r) => Number(r.id));
    if (ids.length) await this.notifications.pushToUsers(ids, { title: 'BetProStar group chat', body: text, url: '/chat', tag: 'group-chat' });
  }

  async markRead(conversationId: number, userId: number, messageId: number) {
    await this.db
      .insert(chatReads)
      .values({ conversationId, userId, lastReadMessageId: messageId })
      .onConflictDoUpdate({ target: [chatReads.conversationId, chatReads.userId], set: { lastReadMessageId: sql`greatest(${chatReads.lastReadMessageId}, excluded.last_read_message_id)` } });
  }

  /* ---------------- player overview ---------------- */

  async summary(userId: number) {
    const group = await this.groupConversation();
    const support = (await this.db.select().from(chatConversations).where(eq(chatConversations.supportUserId, userId)))[0] ?? null;
    const unreadSql = (convId: unknown, excludeBlocked: boolean) => sql`(
      select count(*)::int from chat_messages m
      where m.conversation_id = ${convId} and m.deleted_at is null and (m.sender_user_id is null or m.sender_user_id <> ${userId})
        and m.id > coalesce((select r.last_read_message_id from chat_reads r where r.conversation_id = ${convId} and r.user_id = ${userId}), 0)
        ${excludeBlocked ? sql`and not exists (select 1 from chat_blocks b where b.blocker_id = ${userId} and b.blocked_id = m.sender_user_id)` : sql``}
    )`;
    const [g] = await this.db.execute<{ n: number }>(sql`select ${unreadSql(group.id, true)} as n`);
    const [s] = support ? await this.db.execute<{ n: number }>(sql`select ${unreadSql(support.id, false)} as n`) : [{ n: 0 }];
    const direct = await this.db.execute<{ id: number; other_id: number; other_name: string | null; last_at: Date | null; unread: number; preview: string | null; has_image: boolean; last_mine: boolean }>(sql`
      select c.id, u.id as other_id, u.full_name as other_name, c.last_message_at as last_at,
        ${unreadSql(sql.raw('c.id'), false)} as unread,
        lm.body as preview, (lm.image_id is not null) as has_image, (lm.sender_user_id = ${userId}) as last_mine
      from chat_conversations c
      join users u on u.id = case when c.user_a_id = ${userId} then c.user_b_id else c.user_a_id end
      left join lateral (select m.body, m.image_id, m.sender_user_id from chat_messages m where m.conversation_id = c.id and m.deleted_at is null order by m.id desc limit 1) lm on true
      where c.kind = 'direct' and (c.user_a_id = ${userId} or c.user_b_id = ${userId}) and c.last_message_at is not null
      order by c.last_message_at desc limit 100`);
    const [me] = await this.db.select({ fullName: users.fullName, groupPush: users.chatGroupPush }).from(users).where(eq(users.id, userId));
    const directUnread = direct.reduce((a, d) => a + Number(d.unread), 0);
    return {
      me: { userId, displayName: chatDisplayName(me?.fullName, userId), groupPush: me?.groupPush ?? true, writeProblem: await this.writeProblem(userId) },
      group: { id: group.id, unread: Number(g!.n) },
      support: { id: support?.id ?? null, unread: Number(s!.n) },
      direct: direct.map((d) => ({
        id: Number(d.id),
        other: { userId: Number(d.other_id), displayName: chatDisplayName(d.other_name, Number(d.other_id)) },
        lastMessageAt: d.last_at ? new Date(d.last_at).toISOString() : null,
        preview: d.preview ?? (d.has_image ? '📷 Picture' : ''),
        lastMine: Boolean(d.last_mine),
        unread: Number(d.unread),
      })),
      unread: { group: Number(g!.n), direct: directUnread, support: Number(s!.n), total: Number(g!.n) + directUnread + Number(s!.n) },
    };
  }

  async setGroupPush(userId: number, on: boolean) {
    await this.db.update(users).set({ chatGroupPush: on }).where(eq(users.id, userId));
  }

  async report(messageId: number, reporterId: number, reason: string | null) {
    const [m] = await this.db.select().from(chatMessages).where(eq(chatMessages.id, messageId));
    if (!m) throw new NotFoundException('Message not found');
    await this.requireMember(await this.conversation(m.conversationId), reporterId);
    if (m.senderUserId === reporterId) throw new BadRequestException({ message: 'You cannot report your own message', reason: 'own_message' });
    await this.db.insert(chatReports).values({ messageId, reporterId, reason }).onConflictDoNothing();
  }

  /** May this player see this picture? (Group pictures: any signed-in player.) */
  async imageFor(imageId: string, viewer: { userId?: number; admin?: boolean }) {
    const [img] = await this.db.select().from(chatImages).where(eq(chatImages.id, imageId));
    if (!img) return null;
    if (!viewer.admin) {
      const c = await this.conversation(img.conversationId);
      try {
        await this.requireMember(c, viewer.userId!);
      } catch {
        return null;
      }
      // A removed message's picture is no longer shown to players.
      const [m] = await this.db.select({ deletedAt: chatMessages.deletedAt }).from(chatMessages).where(eq(chatMessages.imageId, imageId));
      if (m?.deletedAt) return null;
    }
    return this.images.read(imageId);
  }

  /* ---------------- staff ---------------- */

  async deleteMessage(messageId: number, adminId: number) {
    const [m] = await this.db
      .update(chatMessages)
      .set({ deletedAt: new Date(), deletedByAdminId: adminId })
      .where(and(eq(chatMessages.id, messageId), isNull(chatMessages.deletedAt)))
      .returning();
    if (!m) return false;
    const c = await this.conversation(m.conversationId);
    this.bus.emit(this.participants(c), () => ({ type: 'deleted', conversationId: c.id, messageId }));
    return true;
  }

  async supportInbox(status: 'open' | 'closed' | 'all', page: number, pageSize: number) {
    const rows = await this.db.execute<Record<string, unknown>>(sql`
      select c.id, c.support_status, c.last_message_at, u.id as user_id, u.full_name, u.phone,
        (select count(*)::int from chat_messages m where m.conversation_id = c.id and m.sender_user_id is not null and m.id > coalesce(c.staff_read_message_id, 0)) as unread,
        lm.body as preview, (lm.image_id is not null) as has_image, (lm.sender_admin_id is not null) as last_staff
      from chat_conversations c
      join users u on u.id = c.support_user_id
      left join lateral (select m.body, m.image_id, m.sender_admin_id from chat_messages m where m.conversation_id = c.id and m.deleted_at is null order by m.id desc limit 1) lm on true
      where c.kind = 'support' and c.last_message_at is not null ${status === 'all' ? sql`` : sql`and c.support_status = ${status}`}
      order by c.last_message_at desc limit ${pageSize} offset ${(page - 1) * pageSize}`);
    return rows.map((r) => ({
      id: Number(r.id),
      status: r.support_status as string,
      lastMessageAt: r.last_message_at ? new Date(r.last_message_at as string).toISOString() : null,
      player: { userId: Number(r.user_id), fullName: (r.full_name as string | null) ?? null, phone: r.phone as string },
      unread: Number(r.unread),
      preview: (r.preview as string | null) ?? (r.has_image ? '📷 Picture' : ''),
      lastFromStaff: Boolean(r.last_staff),
    }));
  }

  async staffUnread() {
    const [r] = await this.db.execute<{ support: number; reports: number }>(sql`
      select
        (select count(*)::int from chat_conversations c where c.kind = 'support' and exists (select 1 from chat_messages m where m.conversation_id = c.id and m.sender_user_id is not null and m.id > coalesce(c.staff_read_message_id, 0))) as support,
        (select count(*)::int from chat_reports where resolved_at is null) as reports`);
    return { support: Number(r!.support), reports: Number(r!.reports) };
  }

  /** Staff view: messages with sender details (players by name and phone). */
  async staffMessages(c: Conversation, before: number | null, limit = 60) {
    const rows = await this.db
      .select({
        id: chatMessages.id,
        senderUserId: chatMessages.senderUserId,
        senderAdminId: chatMessages.senderAdminId,
        body: chatMessages.body,
        imageId: chatMessages.imageId,
        imageWidth: chatImages.width,
        imageHeight: chatImages.height,
        deletedAt: chatMessages.deletedAt,
        fromAssistant: chatMessages.fromAssistant,
        replyToId: chatMessages.replyToId,
        createdAt: chatMessages.createdAt,
        fullName: users.fullName,
        phone: users.phone,
        mutedUntil: users.chatMutedUntil,
        banned: users.chatBanned,
      })
      .from(chatMessages)
      .leftJoin(users, eq(users.id, chatMessages.senderUserId))
      .leftJoin(chatImages, eq(chatImages.id, chatMessages.imageId))
      .where(and(eq(chatMessages.conversationId, c.id), before ? lt(chatMessages.id, before) : undefined))
      .orderBy(desc(chatMessages.id))
      .limit(limit + 1);
    // What each reply answers (a short preview).
    const ids = [...new Set(rows.map((r) => r.replyToId).filter((x): x is number => x !== null))];
    const quoted = ids.length
      ? await this.db
          .select({ id: chatMessages.id, body: chatMessages.body, imageId: chatMessages.imageId, deletedAt: chatMessages.deletedAt, senderUserId: chatMessages.senderUserId, fullName: users.fullName })
          .from(chatMessages)
          .leftJoin(users, eq(users.id, chatMessages.senderUserId))
          .where(sql`${chatMessages.id} in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`)
      : [];
    const quote = (id: number | null) => {
      if (id === null) return null;
      const q = quoted.find((x) => x.id === id);
      if (!q) return { id, senderName: '', text: 'Message no longer available' };
      const text = q.deletedAt ? 'This message was removed' : q.body ? (q.body.length > 120 ? `${q.body.slice(0, 117)}…` : q.body) : '📷 Picture';
      return { id, senderName: q.senderUserId ? chatDisplayName(q.fullName, q.senderUserId) : STAFF_DISPLAY_NAME, text };
    };
    return {
      data: rows
        .slice(0, limit)
        .reverse()
        .map((r) => ({
          id: r.id,
          fromStaff: r.senderAdminId !== null || r.senderUserId === null,
          fromAssistant: r.fromAssistant,
          player: r.senderUserId ? { userId: r.senderUserId, fullName: r.fullName, phone: r.phone, displayName: chatDisplayName(r.fullName, r.senderUserId), mutedUntil: r.mutedUntil?.toISOString() ?? null, banned: r.banned ?? false } : null,
          body: r.body,
          image: r.imageId ? { id: r.imageId, width: r.imageWidth ?? 0, height: r.imageHeight ?? 0 } : null,
          removed: r.deletedAt !== null,
          replyTo: quote(r.replyToId),
          createdAt: r.createdAt.toISOString(),
        })),
      hasMore: rows.length > limit,
    };
  }

  async markStaffRead(c: Conversation) {
    await this.db.execute(sql`update chat_conversations set staff_read_message_id = (select max(id) from chat_messages where conversation_id = ${c.id}) where id = ${c.id}`);
  }

  async setSupportStatus(c: Conversation, status: 'open' | 'closed') {
    // Closing a chat lets the AI assistant answer again the next time the player writes.
    await this.db.update(chatConversations).set({ supportStatus: status, ...(status === 'closed' ? { assistantPausedAt: null } : {}) }).where(eq(chatConversations.id, c.id));
  }

  /** Staff take over from (or give back to) the AI assistant in one support chat. */
  async setAssistantPaused(c: Conversation, paused: boolean) {
    await this.db.update(chatConversations).set({ assistantPausedAt: paused ? new Date() : null }).where(eq(chatConversations.id, c.id));
  }

  async reports(open: boolean, page: number, pageSize: number) {
    const rows = await this.db.execute<Record<string, unknown>>(sql`
      select r.id, r.reason, r.created_at, r.resolved_at, r.resolution,
        m.id as message_id, m.body, m.image_id, m.deleted_at, m.created_at as message_at, c.kind,
        s.id as sender_id, s.full_name as sender_name, s.phone as sender_phone, s.chat_muted_until, s.chat_banned,
        rp.id as reporter_id, rp.full_name as reporter_name
      from chat_reports r
      join chat_messages m on m.id = r.message_id
      join chat_conversations c on c.id = m.conversation_id
      left join users s on s.id = m.sender_user_id
      join users rp on rp.id = r.reporter_id
      where ${open ? sql`r.resolved_at is null` : sql`r.resolved_at is not null`}
      order by r.created_at desc limit ${pageSize} offset ${(page - 1) * pageSize}`);
    return rows.map((r) => ({
      id: Number(r.id),
      reason: r.reason as string | null,
      createdAt: new Date(r.created_at as string).toISOString(),
      resolution: r.resolution as string | null,
      message: { id: Number(r.message_id), body: r.body as string | null, imageId: r.image_id as string | null, removed: r.deleted_at !== null, createdAt: new Date(r.message_at as string).toISOString(), chat: r.kind as ChatKind },
      sender: r.sender_id ? { userId: Number(r.sender_id), fullName: r.sender_name as string | null, phone: r.sender_phone as string, mutedUntil: r.chat_muted_until ? new Date(r.chat_muted_until as string).toISOString() : null, banned: Boolean(r.chat_banned) } : null,
      reporter: { userId: Number(r.reporter_id), displayName: chatDisplayName(r.reporter_name as string | null, Number(r.reporter_id)) },
    }));
  }

  async resolveReport(id: number, adminId: number, action: 'dismiss' | 'delete') {
    const [r] = await this.db.select().from(chatReports).where(eq(chatReports.id, id));
    if (!r) throw new NotFoundException('Report not found');
    if (action === 'delete') await this.deleteMessage(r.messageId, adminId);
    // Resolve every open report about the same message at once.
    await this.db
      .update(chatReports)
      .set({ resolvedAt: new Date(), resolvedByAdminId: adminId, resolution: action === 'delete' ? 'deleted' : 'dismissed' })
      .where(and(eq(chatReports.messageId, r.messageId), isNull(chatReports.resolvedAt)));
    return { messageId: r.messageId };
  }

  async moderatePlayer(userId: number, change: { mutedHours?: number; banned?: boolean }) {
    const set: Partial<typeof users.$inferInsert> = {};
    if (change.mutedHours !== undefined) set.chatMutedUntil = change.mutedHours > 0 ? new Date(Date.now() + change.mutedHours * 3_600_000) : null;
    if (change.banned !== undefined) set.chatBanned = change.banned;
    const [row] = await this.db.update(users).set(set).where(eq(users.id, userId)).returning({ id: users.id, mutedUntil: users.chatMutedUntil, banned: users.chatBanned });
    if (!row) throw new NotFoundException('Player not found');
    return { userId: row.id, mutedUntil: row.mutedUntil?.toISOString() ?? null, banned: row.banned };
  }
}

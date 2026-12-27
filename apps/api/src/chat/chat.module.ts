import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Module, NotFoundException, Param, ParseIntPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CHAT_MAX_LENGTH } from '@betpro/shared';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentPlayer, PlayerGuard } from '../auth/player.guard';
import type { PlayerIdentity } from '../auth/players.service';
import { ChatBus } from './chat-bus';
import { ChatImages } from './chat-images';
import { ChatService } from './chat.service';
import { SupportAssistant } from './support-assistant';

const before = z.coerce.number().int().positive().optional();
const sendSchema = z.object({
  body: z.string().max(CHAT_MAX_LENGTH * 2).nullable().optional(),
  imageId: z.string().regex(/^[a-f0-9]{32}$/).nullable().optional(),
  replyToId: z.number().int().positive().nullable().optional(),
});
const IMAGE_ID = /^[a-f0-9]{32}$/;

function sendImage(reply: FastifyReply, data: Buffer | null) {
  if (!data) throw new NotFoundException('Picture not found');
  // Ids are random and pictures never change, so browsers may keep them; "private" keeps them out of shared caches.
  return reply.header('content-type', 'image/webp').header('cache-control', 'private, max-age=31536000, immutable').header('x-content-type-options', 'nosniff').send(data);
}

@Controller({ path: 'chat', version: '1' })
@UseGuards(PlayerGuard)
export class ChatController {
  constructor(
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(ChatBus) private readonly bus: ChatBus,
  ) {}

  @Get('summary')
  summary(@CurrentPlayer() p: PlayerIdentity) {
    return this.chat.summary(p.id);
  }

  @Get('group')
  async group(@CurrentPlayer() p: PlayerIdentity, @Query() q: Record<string, unknown>) {
    const c = await this.chat.groupConversation();
    return { conversationId: c.id, kind: c.kind, ...(await this.chat.messages(c, p.id, parse(z.object({ before }), q).before ?? null)) };
  }

  @Get('support')
  async support(@CurrentPlayer() p: PlayerIdentity, @Query() q: Record<string, unknown>) {
    const c = await this.chat.supportConversation(p.id);
    return { conversationId: c.id, kind: c.kind, ...(await this.chat.messages(c, p.id, parse(z.object({ before }), q).before ?? null)) };
  }

  /** Opens (or creates) a private chat with another player. */
  @Post('direct')
  @HttpCode(200)
  async direct(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown) {
    const { userId } = parse(z.object({ userId: z.number().int().positive() }), body);
    const c = await this.chat.directConversation(p.id, userId);
    return { conversationId: c.id };
  }

  @Get('conversations/:id')
  async conversation(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number, @Query() q: Record<string, unknown>) {
    const c = await this.chat.conversation(id);
    await this.chat.requireMember(c, p.id);
    const otherId = c.kind === 'direct' ? (c.userAId === p.id ? c.userBId! : c.userAId!) : null;
    return {
      conversationId: c.id,
      kind: c.kind,
      other: otherId ? { userId: otherId, displayName: await this.chat.displayNameOf(otherId) } : null,
      ...(await this.chat.messages(c, p.id, parse(z.object({ before }), q).before ?? null)),
    };
  }

  @Post('conversations/:id/messages')
  async send(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number, @Body() body: unknown) {
    const c = await this.chat.conversation(id);
    await this.chat.requireMember(c, p.id);
    return this.chat.send(c, { userId: p.id }, parse(sendSchema, body));
  }

  @Post('conversations/:id/read')
  @HttpCode(200)
  async read(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number, @Body() body: unknown) {
    const c = await this.chat.conversation(id);
    await this.chat.requireMember(c, p.id);
    const { messageId } = parse(z.object({ messageId: z.number().int().min(0) }), body);
    await this.chat.markRead(c.id, p.id, messageId);
    return { ok: true };
  }

  /** Raw picture bytes (image/jpeg, image/png or image/webp) for a chat. */
  @Post('conversations/:id/images')
  async upload(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number, @Body() body: unknown) {
    const c = await this.chat.conversation(id);
    await this.chat.requireMember(c, p.id);
    if (!Buffer.isBuffer(body)) throw new BadRequestException({ message: 'Send a JPG, PNG or WebP picture', reason: 'bad_image' });
    return this.chat.uploadImage(c, { userId: p.id }, body);
  }

  @Get('images/:imageId')
  async image(@CurrentPlayer() p: PlayerIdentity, @Param('imageId') imageId: string, @Res() reply: FastifyReply) {
    if (!IMAGE_ID.test(imageId)) throw new NotFoundException('Picture not found');
    return sendImage(reply, await this.chat.imageFor(imageId, { userId: p.id }));
  }

  @Post('messages/:id/report')
  @HttpCode(200)
  async report(@CurrentPlayer() p: PlayerIdentity, @Param('id', ParseIntPipe) id: number, @Body() body: unknown) {
    const { reason } = parse(z.object({ reason: z.string().trim().max(200).optional() }), body ?? {});
    await this.chat.report(id, p.id, reason || null);
    return { ok: true };
  }

  @Get('blocks')
  async blocks(@CurrentPlayer() p: PlayerIdentity) {
    return { data: await this.chat.blocks(p.id) };
  }

  @Post('blocks')
  @HttpCode(200)
  async block(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown) {
    const { userId } = parse(z.object({ userId: z.number().int().positive() }), body);
    await this.chat.block(p.id, userId);
    return { ok: true };
  }

  @Delete('blocks/:userId')
  async unblock(@CurrentPlayer() p: PlayerIdentity, @Param('userId', ParseIntPipe) userId: number) {
    await this.chat.unblock(p.id, userId);
    return { ok: true };
  }

  @Patch('preferences')
  async preferences(@CurrentPlayer() p: PlayerIdentity, @Body() body: unknown) {
    const { groupPush } = parse(z.object({ groupPush: z.boolean() }), body);
    await this.chat.setGroupPush(p.id, groupPush);
    return { groupPush };
  }

  /**
   * Live events (Server-Sent Events) while the site is open: new messages and removals.
   * A comment line every 25 s keeps proxies from closing the connection.
   */
  @Get('stream')
  stream(@CurrentPlayer() p: PlayerIdentity, @Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 3000\n\n');
    const unsubscribe = this.bus.subscribe(p.id, (e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    req.raw.on('close', close);
    res.on('error', close);
  }
}

@Controller('admin/chat')
@UseGuards(AdminGuard)
export class AdminChatController {
  constructor(
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get('unread')
  unread() {
    return this.chat.staffUnread();
  }

  @Get('support')
  async inbox(@Query() q: Record<string, unknown>) {
    const v = parse(z.object({ status: z.enum(['open', 'closed', 'all']).default('open'), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(30) }), q);
    return { data: await this.chat.supportInbox(v.status, v.page, v.pageSize), page: v.page, pageSize: v.pageSize };
  }

  /** Open (or start) the support chat with a player, from their admin page, to message them first. */
  @Post('players/:userId/support')
  @HttpCode(200)
  async openSupportWith(@Param('userId', ParseIntPipe) userId: number) {
    const [u] = await this.chat.playerExists(userId);
    if (!u) throw new NotFoundException('Player not found');
    const c = await this.chat.supportConversation(userId);
    return { conversationId: c.id };
  }

  private async supportConv(id: number) {
    const c = await this.chat.conversation(id);
    if (c.kind !== 'support') throw new NotFoundException('Chat not found');
    return c;
  }

  @Get('support/:id')
  async supportChat(@Param('id', ParseIntPipe) id: number, @Query() q: Record<string, unknown>) {
    const c = await this.supportConv(id);
    const r = await this.chat.staffMessages(c, parse(z.object({ before }), q).before ?? null);
    await this.chat.markStaffRead(c);
    return { conversation: { id: c.id, status: c.supportStatus, supportUserId: c.supportUserId, assistantPaused: c.assistantPausedAt !== null }, ...r };
  }

  @Post('support/:id/messages')
  @Roles('owner', 'admin')
  async reply(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity) {
    return this.chat.send(await this.supportConv(id), { adminId: admin.id }, parse(sendSchema, body));
  }

  @Post('support/:id/images')
  @Roles('owner', 'admin')
  async upload(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity) {
    if (!Buffer.isBuffer(body)) throw new BadRequestException({ message: 'Send a JPG, PNG or WebP picture', reason: 'bad_image' });
    return this.chat.uploadImage(await this.supportConv(id), { adminId: admin.id }, body);
  }

  @Post('support/:id/status')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async status(@Param('id', ParseIntPipe) id: number, @Body() body: unknown) {
    const { status } = parse(z.object({ status: z.enum(['open', 'closed']) }), body);
    await this.chat.setSupportStatus(await this.supportConv(id), status);
    return { status };
  }

  /** Take over from the AI assistant in this chat (paused: true), or let it answer again. */
  @Post('support/:id/assistant')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async assistant(@Param('id', ParseIntPipe) id: number, @Body() body: unknown) {
    const { paused } = parse(z.object({ paused: z.boolean() }), body);
    await this.chat.setAssistantPaused(await this.supportConv(id), paused);
    return { paused };
  }

  @Get('group')
  async group(@Query() q: Record<string, unknown>) {
    const c = await this.chat.groupConversation();
    return { conversationId: c.id, ...(await this.chat.staffMessages(c, parse(z.object({ before }), q).before ?? null)) };
  }

  @Get('images/:imageId')
  async image(@Param('imageId') imageId: string, @Res() reply: FastifyReply) {
    if (!IMAGE_ID.test(imageId)) throw new NotFoundException('Picture not found');
    return sendImage(reply, await this.chat.imageFor(imageId, { admin: true }));
  }

  @Post('messages/:id/delete')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async remove(@Param('id', ParseIntPipe) id: number, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const done = await this.chat.deleteMessage(id, admin.id);
    if (done) await this.audit.record({ adminId: admin.id, action: 'chat.message_delete', entity: 'chat_message', entityId: id, ip });
    return { ok: true };
  }

  @Get('reports')
  async reports(@Query() q: Record<string, unknown>) {
    const v = parse(z.object({ status: z.enum(['open', 'resolved']).default('open'), page: z.coerce.number().int().min(1).default(1) }), q);
    return { data: await this.chat.reports(v.status === 'open', v.page, 30) };
  }

  @Post('reports/:id/resolve')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async resolve(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const { action } = parse(z.object({ action: z.enum(['dismiss', 'delete']) }), body);
    const r = await this.chat.resolveReport(id, admin.id, action);
    await this.audit.record({ adminId: admin.id, action: `chat.report_${action}`, entity: 'chat_message', entityId: r.messageId, ip });
    return { ok: true };
  }

  /** Mute a player for some hours (0 = unmute) or ban/unban them from chat. */
  @Post('players/:userId')
  @HttpCode(200)
  @Roles('owner', 'admin')
  async moderate(@Param('userId', ParseIntPipe) userId: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(z.object({ mutedHours: z.number().min(0).max(24 * 365).optional(), banned: z.boolean().optional() }).refine((x) => x.mutedHours !== undefined || x.banned !== undefined, 'Nothing to change'), body);
    const r = await this.chat.moderatePlayer(userId, v);
    await this.audit.record({ adminId: admin.id, action: 'chat.moderate', entity: 'player', entityId: userId, details: v, ip });
    return r;
  }
}

@Module({
  imports: [AdminModule, AuthModule],
  controllers: [ChatController, AdminChatController],
  providers: [ChatBus, ChatImages, ChatService, SupportAssistant],
  exports: [ChatService, SupportAssistant],
})
export class ChatModule {}

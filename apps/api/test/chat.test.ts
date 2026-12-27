import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { MemoryPushSender, PUSH_SENDER } from '../src/notifications/push';
import { NotificationsService } from '../src/notifications/notifications.service';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { ChatBus, type ChatEvent } from '../src/chat/chat-bus';
const uploadDir = mkdtempSync(path.join(tmpdir(), 'betpro-chat-'));
const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let betting: BettingService;
let push: MemoryPushSender;
let notes: NotificationsService;
let bus: ChatBus;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const rid = () => `req-${Date.now()}-${++seq}`;

async function player(phone: string, referralCode?: string) {
  const token = (await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } })).json().token as string;
  return { token, id: (await req('GET', '/api/v1/me', { token })).json().id as number };
}
const deposit = (userId: number, usd: number) =>
  req('POST', `/api/admin/players/${userId}/wallet`, { token: adminToken, body: { type: 'deposit', amountUsd: usd, note: 'cash', requestId: rid() } });
const promo = (body: unknown) => req('POST', '/api/admin/promotions', { token: adminToken, body });

async function match(name = 'A', odds = '3.000') {
  const db = handle.db;
  let [sport] = await db.select().from(sports);
  if (!sport) [sport] = await db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football' }).returning();
  const [c] = await db.insert(competitions).values({ sportId: sport!.id, name: 'League' }).returning();
  const [h, a] = await db.insert(teams).values([{ sportId: sport!.id, name: `${name} H` }, { sportId: sport!.id, name: `${name} A` }]).returning();
  const [e] = await db.insert(events).values({ sportId: sport!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 86_400_000) }).returning();
  const [m] = await db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
  const [home] = await db.insert(selections).values({ marketId: m!.id, label: '1', name: 'Home', odds }).returning();
  return { eventId: e!.id, home: home! };
}
const finish = async (eventId: number, h: number, a: number) => {
  await handle.sql`update events set status = 'finished', regulation_home_score = ${h}, regulation_away_score = ${a} where id = ${eventId}`;
  await betting.settlePending();
};

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', PUSH_PROVIDER: 'memory', CHAT_UPLOAD_DIR: uploadDir }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  betting = app.get(BettingService);
  push = app.get(PUSH_SENDER);
  notes = app.get(NotificationsService);
  bus = app.get(ChatBus);
  wallet = app.get(WalletService);
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts,
    agent_commissions, referral_clicks, agents, phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users,
    selections, markets, events, teams, competitions, sports restart identity cascade`;
  push.sent.length = 0;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

const FCM = (id: string) => `https://fcm.googleapis.com/fcm/send/${id}`;
const KEYS = { p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22) };
const subscribe = (token: string, endpoint: string) => req('POST', '/api/v1/push/subscribe', { token, body: { endpoint, keys: KEYS } });
const say = (token: string, conv: number, body: unknown) => req('POST', `/api/v1/chat/conversations/${conv}/messages`, { token, body });
const group = async (token: string) => (await req('GET', '/api/v1/chat/group', { token })).json();
const png = (w = 40, h = 30) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 20, b: 20 } } }).png().toBuffer();
const upload = (token: string, conv: number, data: Buffer, type = 'image/png') =>
  app.inject({ method: 'POST', url: `/api/v1/chat/conversations/${conv}/images`, payload: data, headers: { authorization: `Bearer ${token}`, 'content-type': type } });
const named = async (phone: string, fullName: string) => {
  const p = await player(phone);
  await handle.sql`update users set full_name = ${fullName} where id = ${p.id}`;
  return p;
};
const listen = (userId: number) => {
  const events: ChatEvent[] = [];
  const stop = bus.subscribe(userId, (e) => events.push(e));
  return { events, stop };
};

describe('group chat', () => {
  it('everyone can talk; names show as first name + initial, never phone numbers; online players get it live', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const b = await named('+263771200002', 'Rudo Banda');
    const g = await group(a.token);
    const live = listen(b.id);
    const r = await say(a.token, g.conversationId, { body: '  Who is backing Arsenal tonight?  ' });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ body: 'Who is backing Arsenal tonight?', mine: true, sender: { kind: 'player', displayName: 'Tendai M.' } });
    expect(live.events).toEqual([expect.objectContaining({ type: 'message', kind: 'group', message: expect.objectContaining({ mine: false, body: 'Who is backing Arsenal tonight?' }) })]);
    live.stop();
    const seen = await group(b.token);
    expect(seen.data).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain('263771200001');
    expect((await req('GET', '/api/v1/chat/summary', { token: b.token })).json().unread).toMatchObject({ group: 1, total: 1 });
    await req('POST', `/api/v1/chat/conversations/${g.conversationId}/read`, { token: b.token, body: { messageId: seen.data[0].id } });
    expect((await req('GET', '/api/v1/chat/summary', { token: b.token })).json().unread.total).toBe(0);
  });

  it('replies show which message they answer, for everyone; staff can remove any message for everyone', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const b = await named('+263771200002', 'Rudo Banda');
    const g = await group(a.token);
    const q = (await say(a.token, g.conversationId, { body: 'Who is backing Arsenal tonight?' })).json();
    const live = listen(a.id);
    const r = await say(b.token, g.conversationId, { body: 'Me! 2-1 Arsenal', replyToId: q.id });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().replyTo).toMatchObject({ id: q.id, senderName: 'Tendai M.', text: 'Who is backing Arsenal tonight?', removed: false });
    expect(live.events[0]).toMatchObject({ type: 'message', message: { replyTo: { id: q.id, senderName: 'Tendai M.' } } });
    live.stop();
    // Everyone sees the quote.
    const seen = (await group(a.token)).data;
    expect(seen.at(-1)).toMatchObject({ body: 'Me! 2-1 Arsenal', replyTo: { id: q.id, text: 'Who is backing Arsenal tonight?' } });
    // Replying to a message of another chat, or one that does not exist, is refused.
    const dm = (await req('POST', '/api/v1/chat/direct', { token: b.token, body: { userId: a.id } })).json().conversationId;
    expect((await say(b.token, dm, { body: 'x', replyToId: q.id })).json().reason).toBe('bad_reply');
    expect((await say(b.token, g.conversationId, { body: 'x', replyToId: 999999 })).json().reason).toBe('bad_reply');
    // Staff see replies too, and remove the original for everyone: the reply then says so.
    const staffView = (await req('GET', '/api/admin/chat/group', { token: adminToken })).json().data;
    expect(staffView.at(-1)).toMatchObject({ body: 'Me! 2-1 Arsenal', replyTo: { id: q.id, senderName: 'Tendai M.' } });
    expect((await req('POST', `/api/admin/chat/messages/${q.id}/delete`, { token: adminToken })).statusCode).toBe(200);
    const after = (await group(b.token)).data;
    expect(after.find((m: { id: number }) => m.id === q.id)).toMatchObject({ removed: true, body: null });
    expect(after.at(-1).replyTo).toMatchObject({ removed: true, text: 'This message was removed' });
  });

  it('pushes to offline players, at most once per 10 minutes, never to the sender, online players or people who muted group pushes', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const b = await named('+263771200002', 'Rudo Banda');
    const c = await named('+263771200003', 'Farai Ncube');
    const d = await named('+263771200004', 'Online Person');
    for (const [p, id] of [[a, 'a'], [b, 'b'], [c, 'c'], [d, 'd']] as const) await subscribe(p.token, FCM(id));
    await req('PATCH', '/api/v1/chat/preferences', { token: c.token, body: { groupPush: false } });
    const online = listen(d.id);
    const g = await group(a.token);
    await say(a.token, g.conversationId, { body: 'Goal!' });
    await say(a.token, g.conversationId, { body: 'Another one' });
    online.stop();
    expect(push.sent.map((s) => s.endpoint)).toEqual([FCM('b')]);
    expect(push.sent[0]!.payload).toMatchObject({ title: 'BetProStar group chat', body: 'Tendai M.: Goal!', url: '/chat' });
  });

  it('blocking hides a player’s group messages and stops private messages both ways', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const b = await named('+263771200002', 'Rudo Banda');
    const g = await group(a.token);
    await say(b.token, g.conversationId, { body: 'spam spam' });
    await req('POST', '/api/v1/chat/blocks', { token: a.token, body: { userId: b.id } });
    expect((await group(a.token)).data).toHaveLength(0);
    const live = listen(a.id);
    await say(b.token, g.conversationId, { body: 'more spam' });
    expect(live.events).toHaveLength(0);
    live.stop();
    expect((await req('POST', '/api/v1/chat/direct', { token: b.token, body: { userId: a.id } })).statusCode).toBe(403);
    expect((await req('POST', '/api/v1/chat/direct', { token: a.token, body: { userId: b.id } })).statusCode).toBe(403);
    expect((await req('GET', '/api/v1/chat/blocks', { token: a.token })).json().data).toEqual([{ userId: b.id, displayName: 'Rudo B.' }]);
    await req('DELETE', `/api/v1/chat/blocks/${b.id}`, { token: a.token });
    expect((await group(a.token)).data).toHaveLength(2);
  });

  it('limits flooding and message length, and refuses empty messages', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const g = await group(a.token);
    expect((await say(a.token, g.conversationId, { body: '   ' })).statusCode).toBe(400);
    expect((await say(a.token, g.conversationId, { body: 'x'.repeat(1001) })).statusCode).toBe(400);
    for (let i = 0; i < 15; i++) expect((await say(a.token, g.conversationId, { body: `m${i}` })).statusCode).toBe(201);
    expect((await say(a.token, g.conversationId, { body: 'one too many' })).statusCode).toBe(429);
  });
});

describe('private chats', () => {
  it('two players chat privately; others cannot read it; offline recipient gets a push', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const b = await named('+263771200002', 'Rudo Banda');
    const c = await named('+263771200003', 'Farai Ncube');
    await subscribe(b.token, FCM('b'));
    const conv = (await req('POST', '/api/v1/chat/direct', { token: a.token, body: { userId: b.id } })).json().conversationId;
    expect((await req('POST', '/api/v1/chat/direct', { token: b.token, body: { userId: a.id } })).json().conversationId).toBe(conv); // same chat
    await say(a.token, conv, { body: 'Hi Rudo, check this ticket' });
    expect(push.sent).toEqual([expect.objectContaining({ endpoint: FCM('b'), payload: expect.objectContaining({ title: 'Tendai M.', url: `/chat/messages/${conv}` }) })]);
    const asB = (await req('GET', `/api/v1/chat/conversations/${conv}`, { token: b.token })).json();
    expect(asB).toMatchObject({ kind: 'direct', other: { userId: a.id, displayName: 'Tendai M.' } });
    expect(asB.data[0].body).toBe('Hi Rudo, check this ticket');
    expect((await req('GET', `/api/v1/chat/conversations/${conv}`, { token: c.token })).statusCode).toBe(404);
    expect((await say(c.token, conv, { body: 'let me in' })).statusCode).toBe(404);
    const summary = (await req('GET', '/api/v1/chat/summary', { token: b.token })).json();
    expect(summary.direct).toEqual([expect.objectContaining({ id: conv, other: { userId: a.id, displayName: 'Tendai M.' }, preview: 'Hi Rudo, check this ticket', unread: 1 })]);
    expect((await req('POST', '/api/v1/chat/direct', { token: a.token, body: { userId: a.id } })).statusCode).toBe(400);
  });
});

describe('pictures', () => {
  it('players send pictures; the server re-encodes them; only chat members can open them', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const b = await named('+263771200002', 'Rudo Banda');
    const c = await named('+263771200003', 'Farai Ncube');
    const conv = (await req('POST', '/api/v1/chat/direct', { token: a.token, body: { userId: b.id } })).json().conversationId;
    // A photo with GPS metadata: it must be gone after upload.
    const withGps = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#0a0' } }).jpeg().withExif({ IFD0: { Make: 'PhoneCo' }, IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '17/1 49/1 0/1' } }).toBuffer();
    const up = await upload(a.token, conv, withGps, 'image/jpeg');
    expect(up.statusCode).toBe(201);
    expect(up.json()).toMatchObject({ width: 1600, height: 1067 });
    const msg = (await say(a.token, conv, { imageId: up.json().imageId, body: 'see arrow' })).json();
    expect(msg.image).toMatchObject({ id: up.json().imageId, width: 1600 });

    const got = await req('GET', `/api/v1/chat/images/${msg.image.id}`, { token: b.token });
    expect(got.statusCode).toBe(200);
    expect(got.headers['content-type']).toBe('image/webp');
    expect(got.headers['cache-control']).toContain('private');
    const meta = await sharp(got.rawPayload).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();
    expect((await req('GET', `/api/v1/chat/images/${msg.image.id}`, { token: c.token })).statusCode).toBe(404);
    expect((await req('GET', '/api/v1/chat/images/../../etc/passwd', { token: b.token })).statusCode).toBe(404);
  });

  it('refuses files that are not pictures, reuse of someone else’s picture, and pictures from another chat', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const b = await named('+263771200002', 'Rudo Banda');
    const g = await group(a.token);
    expect((await upload(a.token, g.conversationId, Buffer.from('<svg onload=alert(1)>'), 'image/png')).statusCode).toBe(400);
    expect((await upload(a.token, g.conversationId, Buffer.from('%PDF-1.7 fake'), 'image/jpeg')).statusCode).toBe(400);
    const notImage = await app.inject({ method: 'POST', url: `/api/v1/chat/conversations/${g.conversationId}/images`, payload: '<html>', headers: { authorization: `Bearer ${a.token}`, 'content-type': 'text/html' } });
    expect(notImage.statusCode).toBeGreaterThanOrEqual(400);
    const img = (await upload(a.token, g.conversationId, await png())).json();
    expect((await say(b.token, g.conversationId, { imageId: img.imageId })).statusCode).toBe(400); // not b's upload
    const conv = (await req('POST', '/api/v1/chat/direct', { token: a.token, body: { userId: b.id } })).json().conversationId;
    expect((await say(a.token, conv, { imageId: img.imageId })).statusCode).toBe(400); // uploaded to the group, not this chat
    expect((await say(a.token, g.conversationId, { imageId: img.imageId })).statusCode).toBe(201);
    expect((await say(a.token, g.conversationId, { imageId: img.imageId })).statusCode).toBe(400); // used once only
  });
});

describe('support chat', () => {
  it('staff message a player first from their account page; the player sees it in their support chat', async () => {
    const p = await named('+263771200091', 'Chipo Dube');
    const open = await req('POST', `/api/admin/chat/players/${p.id}/support`, { token: adminToken, body: {} });
    expect(open.statusCode, open.body).toBe(200);
    const conv = open.json().conversationId as number;
    // Opening again gives the same chat.
    expect((await req('POST', `/api/admin/chat/players/${p.id}/support`, { token: adminToken, body: {} })).json().conversationId).toBe(conv);
    expect((await req('POST', '/api/admin/chat/players/999999/support', { token: adminToken, body: {} })).statusCode).toBe(404);
    const sent = await req('POST', `/api/admin/chat/support/${conv}/messages`, { token: adminToken, body: { body: 'Hello Chipo, your withdrawal is ready.' } });
    expect(sent.statusCode, sent.body).toBe(201);
    const mine = (await req('GET', '/api/v1/chat/support', { token: p.token })).json();
    expect(mine.data.at(-1)).toMatchObject({ body: 'Hello Chipo, your withdrawal is ready.', sender: { kind: 'staff' } });
    expect((await req('GET', '/api/v1/chat/summary', { token: p.token })).json().unread.support).toBe(1);
  });

  it('the player writes to support; staff see it in the inbox, reply with text and a picture; the player is notified', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    await subscribe(a.token, FCM('a'));
    const s = (await req('GET', '/api/v1/chat/support', { token: a.token })).json();
    await say(a.token, s.conversationId, { body: 'My deposit is not showing' });
    expect((await req('GET', '/api/admin/chat/unread', { token: adminToken })).json()).toMatchObject({ support: 1 });
    const inbox = (await req('GET', '/api/admin/chat/support', { token: adminToken })).json().data;
    expect(inbox[0]).toMatchObject({ id: s.conversationId, status: 'open', unread: 1, preview: 'My deposit is not showing', player: { fullName: 'Tendai Moyo', phone: '+263771200001' } });
    const view = (await req('GET', `/api/admin/chat/support/${s.conversationId}`, { token: adminToken })).json();
    expect(view.data[0]).toMatchObject({ fromStaff: false, body: 'My deposit is not showing' });
    expect((await req('GET', '/api/admin/chat/unread', { token: adminToken })).json().support).toBe(0);

    const img = await app.inject({ method: 'POST', url: `/api/admin/chat/support/${s.conversationId}/images`, payload: await png(), headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'image/png' } });
    expect(img.statusCode).toBe(201);
    const replyRes = await req('POST', `/api/admin/chat/support/${s.conversationId}/messages`, { token: adminToken, body: { body: 'Tap here (see the arrow)', imageId: img.json().imageId } });
    expect(replyRes.statusCode).toBe(201);
    expect(push.sent).toEqual([expect.objectContaining({ endpoint: FCM('a'), payload: expect.objectContaining({ title: 'BetProStar Support', url: '/chat/support' }) })]);
    const mine = (await req('GET', '/api/v1/chat/support', { token: a.token })).json();
    expect(mine.data[1]).toMatchObject({ sender: { kind: 'staff', displayName: 'BetProStar Support' }, body: 'Tap here (see the arrow)', image: { id: img.json().imageId } });
    expect((await req('GET', `/api/v1/chat/images/${img.json().imageId}`, { token: a.token })).statusCode).toBe(200);
    await req('POST', `/api/admin/chat/support/${s.conversationId}/status`, { token: adminToken, body: { status: 'closed' } });
    expect((await req('GET', '/api/admin/chat/support?status=closed', { token: adminToken })).json().data).toHaveLength(1);
  });
});

describe('moderation', () => {
  it('players report; staff remove the message (gone for everyone, live) and can mute or ban', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const b = await named('+263771200002', 'Rudo Banda');
    const g = await group(a.token);
    const bad = (await say(b.token, g.conversationId, { body: 'buy my fake tips' })).json();
    expect((await req('POST', `/api/v1/chat/messages/${bad.id}/report`, { token: b.token, body: {} })).statusCode).toBe(400); // own message
    await req('POST', `/api/v1/chat/messages/${bad.id}/report`, { token: a.token, body: { reason: 'scam' } });
    const reports = (await req('GET', '/api/admin/chat/reports', { token: adminToken })).json().data;
    expect(reports[0]).toMatchObject({ reason: 'scam', message: { body: 'buy my fake tips', chat: 'group' }, sender: { phone: '+263771200002' }, reporter: { displayName: 'Tendai M.' } });
    const live = listen(a.id);
    await req('POST', `/api/admin/chat/reports/${reports[0].id}/resolve`, { token: adminToken, body: { action: 'delete' } });
    expect(live.events).toEqual([{ type: 'deleted', conversationId: g.conversationId, messageId: bad.id }]);
    live.stop();
    expect((await group(a.token)).data[0]).toMatchObject({ removed: true, body: null });

    await req('POST', `/api/admin/chat/players/${b.id}`, { token: adminToken, body: { mutedHours: 24 } });
    const muted = await say(b.token, g.conversationId, { body: 'hello?' });
    expect(muted.statusCode).toBe(403);
    expect(muted.json().message).toMatch(/send messages again after/);
    await req('POST', `/api/admin/chat/players/${b.id}`, { token: adminToken, body: { mutedHours: 0, banned: true } });
    expect((await say(b.token, g.conversationId, { body: 'hello?' })).json().message).toMatch(/no longer send/);
    expect((await req('GET', '/api/v1/chat/summary', { token: b.token })).json().me.writeProblem).toMatch(/no longer send/);
    // Support stays reachable for banned players.
    const sup = (await req('GET', '/api/v1/chat/support', { token: b.token })).json();
    expect((await say(b.token, sup.conversationId, { body: 'Why was I banned?' })).statusCode).toBe(201);
    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data.map((x: { action: string }) => x.action);
    expect(audit).toEqual(expect.arrayContaining(['chat.report_delete', 'chat.moderate']));
  });
});

describe('live connection', () => {
  it('streams events to the open site', async () => {
    const a = await named('+263771200001', 'Tendai Moyo');
    const b = await named('+263771200002', 'Rudo Banda');
    await app.listen(0, '127.0.0.1');
    const address = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    const ctrl = new AbortController();
    const res = await fetch(`${address}/api/v1/chat/stream`, { headers: { authorization: `Bearer ${b.token}` }, signal: ctrl.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const g = await group(a.token);
    for (let i = 0; i < 50 && !bus.isOnline(b.id); i++) await new Promise((r) => setTimeout(r, 10));
    await say(a.token, g.conversationId, { body: 'live!' });
    let text = '';
    while (!text.includes('live!')) text += new TextDecoder().decode((await reader.read()).value);
    expect(text).toContain('"type":"message"');
    ctrl.abort();
    expect((await fetch(`${address}/api/v1/chat/stream`)).status).toBe(401);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { SecretsService } from '../src/secrets/secrets.service';
import { SupportAssistant } from '../src/chat/support-assistant';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let owner: string;
let gemini: Server;
/** What the fake Gemini received, and what it answers next. */
const calls: { url: string; key: string | undefined; body: { systemInstruction: { parts: { text: string }[] }; contents: { role: string; parts: { text: string }[] }[] } }[] = [];
let nextReply = 'Hello! How can I help?';
let failNext = false;

const req = (method: 'GET' | 'POST' | 'PUT', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
async function player(phone: string) {
  const token = (await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Rudo Moyo' } })).json().token as string;
  return { token, id: (await req('GET', '/api/v1/me', { token })).json().id as number };
}
const assistant = () => app.get(SupportAssistant);
async function say(token: string, text: string) {
  const s = (await req('GET', '/api/v1/chat/support', { token })).json();
  expect((await req('POST', `/api/v1/chat/conversations/${s.conversationId}/messages`, { token, body: { body: text } })).statusCode).toBe(201);
  await assistant().last;
  return s.conversationId as number;
}
const history = async (token: string) => (await req('GET', '/api/v1/chat/support', { token })).json().data as { body: string; sender: { kind: string; displayName: string; assistant?: boolean } }[];

beforeAll(async () => {
  gemini = createServer((r, res) => {
    let data = '';
    r.on('data', (c) => (data += c));
    r.on('end', () => {
      calls.push({ url: r.url ?? '', key: r.headers['x-goog-api-key'] as string | undefined, body: JSON.parse(data) });
      if (failNext) {
        failNext = false;
        res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'boom' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ candidates: [{ content: { parts: [{ text: nextReply }] } }] }));
    });
  });
  await new Promise<void>((ok) => gemini.listen(0, '127.0.0.1', ok));
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  const port = (gemini.address() as AddressInfo).port;
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', PUSH_PROVIDER: 'memory', CHAT_UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'chat-')), GEMINI_BASE_URL: `http://127.0.0.1:${port}`, GEMINI_VERTEX_BASE_URL: `http://127.0.0.1:${port}` }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => {
  // Leave no Gemini key or switch behind for other test files.
  if (handle) await handle.sql`truncate app_secrets`;
  await app?.close();
  await handle?.close();
  gemini?.close();
});
beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, user_sessions, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'owner@example.com', passwordHash: await hashPassword('owner-pass-123456'), role: 'owner' });
  owner = (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token;
  await app.get(SecretsService).refresh();
  calls.length = 0;
  nextReply = 'Hello! How can I help?';
});

describe('AI support assistant (Google Gemini)', () => {
  it('stays silent until the owner adds a key and turns it on', async () => {
    const p = await player('+263771700001');
    await say(p.token, 'Hi');
    expect(calls).toHaveLength(0);
    expect((await history(p.token)).map((m) => m.body)).toEqual(['Hi']);
  });

  it('answers in the support chat as an AI, knows the rules and the player’s own account, never their phone', async () => {
    const save = await req('PUT', '/api/admin/integrations', { token: owner, body: { values: { GEMINI_API_KEY: 'AIzaSyTestKey_1234567890abcdefghijklm', GEMINI_SUPPORT: 'on', GEMINI_MODEL: 'gemini-2.5-flash' } } });
    expect(save.statusCode).toBe(200);
    expect(save.json().status.ai).toEqual({ ready: true });
    const p = await player('+263771700002');
    nextReply = 'You can deposit with EcoCash on the Deposit page.';
    await say(p.token, 'How do I deposit?');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/v1beta/models/gemini-2.5-flash:generateContent');
    expect(calls[0]!.key).toBe('AIzaSyTestKey_1234567890abcdefghijklm');
    const system = calls[0]!.body.systemInstruction.parts[0]!.text;
    expect(system).toContain('BetProStar Assistant');
    expect(system).toContain('Main balance: $0.00');
    expect(system).toContain('[HANDOFF]');
    expect(system).not.toContain('771700002');
    expect(system).not.toContain('Rudo');
    expect(calls[0]!.body.contents).toEqual([{ role: 'user', parts: [{ text: 'How do I deposit?' }] }]);
    const msgs = await history(p.token);
    expect(msgs.at(-1)).toMatchObject({ body: 'You can deposit with EcoCash on the Deposit page.', sender: { kind: 'staff', displayName: 'BetProStar Assistant (AI)', assistant: true } });

    // The conversation so far goes with the next question.
    nextReply = 'Withdrawals are approved by our team.';
    await say(p.token, 'And withdrawals?');
    expect(calls[1]!.body.contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
  });

  it('hands the chat to a person, then stays quiet until the chat is closed; staff replies also stop it', async () => {
    await req('PUT', '/api/admin/integrations', { token: owner, body: { values: { GEMINI_API_KEY: 'AIzaSyTestKey_1234567890abcdefghijklm', GEMINI_SUPPORT: 'on' } } });
    const p = await player('+263771700003');
    nextReply = '[HANDOFF] I am passing you to our team. A person will reply here soon.';
    const cid = await say(p.token, 'My deposit of $20 did not arrive');
    expect((await history(p.token)).at(-1)!.body).toBe('I am passing you to our team. A person will reply here soon.');
    expect((await req('GET', `/api/admin/chat/support/${cid}`, { token: owner })).json().conversation.assistantPaused).toBe(true);
    await say(p.token, 'Hello?');
    expect(calls).toHaveLength(1); // quiet: a person takes over

    // Closing the chat lets the assistant answer again next time.
    await req('POST', `/api/admin/chat/support/${cid}/status`, { token: owner, body: { status: 'closed' } });
    nextReply = 'Hi again!';
    await say(p.token, 'New question');
    expect(calls).toHaveLength(2);
    // A staff reply pauses it in that chat.
    await req('POST', `/api/admin/chat/support/${cid}/messages`, { token: owner, body: { body: 'Hi, this is Tatenda from support.' } });
    await say(p.token, 'Thanks Tatenda');
    expect(calls).toHaveLength(2);
    // Staff can hand it back.
    await req('POST', `/api/admin/chat/support/${cid}/assistant`, { token: owner, body: { paused: false } });
    await say(p.token, 'One more thing');
    expect(calls).toHaveLength(3);
  });

  it('also works with a Vertex AI express key (starts with "AQ."), sent to the Vertex AI address', async () => {
    const key = 'AQ.TestVertexKey-abcdefghijklmnopqrstuvwxyz_0123456789';
    const save = await req('PUT', '/api/admin/integrations', { token: owner, body: { values: { GEMINI_API_KEY: key, GEMINI_SUPPORT: 'on', GEMINI_MODEL: 'gemini-2.5-flash' } } });
    expect(save.statusCode).toBe(200);
    expect(JSON.stringify(save.json())).not.toContain(key);
    const p = await player('+263771700005');
    nextReply = 'Hi from Vertex';
    await say(p.token, 'Hello');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/v1/publishers/google/models/gemini-2.5-flash:generateContent');
    expect(calls[0]!.key).toBe(key);
    expect((await history(p.token)).at(-1)!.body).toBe('Hi from Vertex');
  });

  it('a Gemini error never breaks the chat; the Test button reports it', async () => {
    await req('PUT', '/api/admin/integrations', { token: owner, body: { values: { GEMINI_API_KEY: 'AIzaSyTestKey_1234567890abcdefghijklm', GEMINI_SUPPORT: 'on' } } });
    const p = await player('+263771700004');
    failNext = true;
    await say(p.token, 'Hi');
    expect((await history(p.token)).map((m) => m.body)).toEqual(['Hi']);
    nextReply = 'It works';
    expect((await req('POST', '/api/admin/integrations/test/ai', { token: owner })).json()).toMatchObject({ ok: true, reply: 'It works' });
    failNext = true;
    expect((await req('POST', '/api/admin/integrations/test/ai', { token: owner })).json()).toMatchObject({ ok: false, message: 'Gemini 500: boom' });
  });
});

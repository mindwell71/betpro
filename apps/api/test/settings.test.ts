import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { SettingsService } from '../src/settings/settings.module';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let betting: BettingService;
let settings: SettingsService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, opts: { token?: string; body?: unknown } = {}) =>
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
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  betting = app.get(BettingService);
  settings = app.get(SettingsService);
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
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
  await settings.refresh();
});

const patch = (body: unknown, token = adminToken) => req('PATCH', '/api/admin/settings/betting', { token, body });
const bet = (token: string, selectionId: number, stake: number) =>
  req('POST', '/api/v1/tickets', { token, body: { selections: [{ selectionId, odds: 3 }], stake, clientRequestId: rid() } });

describe('betting settings', () => {
  it('starts from the server defaults and staff changes apply at once', async () => {
    const limits = (await req('GET', '/api/v1/betting/limits')).json();
    expect(limits).toMatchObject({ minStakeCents: 50, maxStakeCents: 50_000, bettingEnabled: true, liveBettingEnabled: true });
    expect(limits).not.toHaveProperty('houseCommissionBp');
    const r = await patch({ minStakeUsd: 1, maxStakeUsd: 200, postponedVoidHours: 3 });
    expect(r.statusCode).toBe(200);
    expect((await req('GET', '/api/v1/betting/limits')).json()).toMatchObject({ minStakeCents: 100, maxStakeCents: 20_000, postponedVoidHours: 3 });

    const p = await player('+263771200001');
    await deposit(p.id, 50);
    const m = await match();
    expect((await bet(p.token, m.home.id, 0.5)).json().reason).toBe('stake_too_low');
    expect((await bet(p.token, m.home.id, 300)).json().reason).toBe('stake_too_high');
    expect((await bet(p.token, m.home.id, 10)).json()).toMatchObject({ potentialPayoutCents: 3000 }); // $10 × 3.00, paid in full

    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data;
    expect(audit.find((a: { action: string }) => a.action === 'settings.betting').details.minStakeCents).toEqual({ from: 50, to: 100 });
  });

  it('pausing betting refuses new tickets; reset goes back to defaults', async () => {
    const p = await player('+263771200001');
    await deposit(p.id, 10);
    const m = await match();
    await patch({ bettingEnabled: false });
    expect((await bet(p.token, m.home.id, 1)).json().reason).toBe('betting_paused');
    await patch({ reset: ['bettingEnabled'] });
    expect((await bet(p.token, m.home.id, 1)).statusCode).toBe(201);
  });

  it('rejects impossible combinations and unknown fields; viewers cannot change settings', async () => {
    expect((await patch({ minStakeUsd: 900 })).statusCode).toBe(400); // above the max stake
    expect((await patch({ houseCommissionPercent: 20 })).statusCode).toBe(400); // the company commission no longer exists
    expect((await patch({ hack: true })).statusCode).toBe(400);
    await handle.db.insert(adminUsers).values({ email: 'view@example.com', passwordHash: await hashPassword('view-pass-123456'), role: 'viewer' });
    const viewer = (await req('POST', '/api/admin/auth/login', { body: { email: 'view@example.com', password: 'view-pass-123456' } })).json().token;
    expect((await patch({ minStakeUsd: 1 }, viewer)).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/settings', { token: viewer })).statusCode).toBe(200);
  });
});

describe('betting rules', () => {
  it('players read the rules with current values; staff can edit and reset them', async () => {
    let rules = (await req('GET', '/api/v1/rules')).json();
    expect(rules.text).toContain('Minimum stake per ticket: $0.50');
    expect(rules.text).toContain('BetProStar takes nothing from your winnings');
    expect(rules.text).not.toMatch(/commission/i);
    await patch({ minStakeUsd: 2 });
    expect((await req('GET', '/api/v1/rules')).json().text).toContain('Minimum stake per ticket: $2.00');

    const put = await req('PUT', '/api/admin/settings/rules', { token: adminToken, body: { text: 'House rules: minimum {minStake}, max {maxWin}.' } });
    expect(put.statusCode).toBe(200);
    rules = (await req('GET', '/api/v1/rules')).json();
    expect(rules.text).toBe('House rules: minimum $2.00, max $5,000.00.');
    expect(rules.updatedAt).not.toBeNull();
    expect((await req('GET', '/api/admin/settings', { token: adminToken })).json().rules).toMatchObject({ isDefault: false, text: 'House rules: minimum {minStake}, max {maxWin}.' });

    await req('PUT', '/api/admin/settings/rules', { token: adminToken, body: { text: null } });
    expect((await req('GET', '/api/v1/rules')).json().text).toContain('1. General');
    expect((await req('PUT', '/api/admin/settings/rules', { token: adminToken, body: { text: 'short' } })).statusCode).toBe(400);
  });
});

describe('WhatsApp group button', () => {
  const put = (url: string | null, token = adminToken) => req('PUT', '/api/admin/settings/whatsapp', { token, body: { url } });

  it('staff save a WhatsApp group invite link; the site reads it; removing it hides the button', async () => {
    expect((await req('GET', '/api/v1/site')).json()).toEqual({ maintenance: null, geoBlocked: null, whatsappGroupUrl: null, telegramGroupUrl: null, supportAssistant: false });
    expect((await put('https://example.com/group')).statusCode).toBe(400);
    expect((await put('https://chat.whatsapp.com/<script>')).statusCode).toBe(400);
    expect((await put('https://chat.whatsapp.com/AbCdEf123456GhIj', 'not-a-token')).statusCode).toBe(401);
    const ok = await put('https://chat.whatsapp.com/AbCdEf123456GhIj');
    expect(ok.statusCode).toBe(200);
    expect((await req('GET', '/api/v1/site')).json()).toEqual({ maintenance: null, geoBlocked: null, whatsappGroupUrl: 'https://chat.whatsapp.com/AbCdEf123456GhIj', telegramGroupUrl: null, supportAssistant: false });
    expect((await req('GET', '/api/admin/settings', { token: adminToken })).json().whatsappGroupUrl).toBe('https://chat.whatsapp.com/AbCdEf123456GhIj');
    // Links copied from WhatsApp carry extra text after the code: it is accepted and cleaned.
    expect((await put('https://chat.whatsapp.com/E2ALTxsU8ZqCikg2TrKVUb?s=cl&p=a&iam=2')).json()).toEqual({ whatsappGroupUrl: 'https://chat.whatsapp.com/E2ALTxsU8ZqCikg2TrKVUb' });
    expect((await put('chat.whatsapp.com/E2ALTxsU8ZqCikg2TrKVUb')).json()).toEqual({ whatsappGroupUrl: 'https://chat.whatsapp.com/E2ALTxsU8ZqCikg2TrKVUb' });
    expect((await put('https://chat.whatsapp.com.evil.example/E2ALTxsU8ZqCikg2TrKVUb')).statusCode).toBe(400);
    expect((await req('GET', '/api/v1/site')).json()).toEqual({ maintenance: null, geoBlocked: null, whatsappGroupUrl: 'https://chat.whatsapp.com/E2ALTxsU8ZqCikg2TrKVUb', telegramGroupUrl: null, supportAssistant: false });
    await put(null);
    expect((await req('GET', '/api/v1/site')).json()).toEqual({ maintenance: null, geoBlocked: null, whatsappGroupUrl: null, telegramGroupUrl: null, supportAssistant: false });
    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data.map((a: { action: string }) => a.action);
    expect(audit).toEqual(expect.arrayContaining(['settings.whatsapp', 'settings.whatsapp_removed']));
  });
});

describe('Telegram group button', () => {
  const put = (url: string | null, token = adminToken) => req('PUT', '/api/admin/settings/telegram', { token, body: { url } });

  it('staff save a Telegram group link (t.me only); the site reads it; removing it hides the button', async () => {
    expect((await put('https://example.com/group')).statusCode).toBe(400);
    expect((await put('https://t.me.evil.example/betprostar')).statusCode).toBe(400);
    expect((await put('https://t.me/<script>')).statusCode).toBe(400);
    expect((await put('https://t.me/betprostar', 'not-a-token')).statusCode).toBe(401);
    expect((await put('https://t.me/BetProStarZW')).json()).toEqual({ telegramGroupUrl: 'https://t.me/BetProStarZW' });
    // Invite links and links without https, or with extra text after them, are accepted and cleaned.
    expect((await put('t.me/+AbCdEf123456GhIj?start=1')).json()).toEqual({ telegramGroupUrl: 'https://t.me/+AbCdEf123456GhIj' });
    expect((await put('https://telegram.me/joinchat/AbCdEf123456GhIj')).json()).toEqual({ telegramGroupUrl: 'https://t.me/joinchat/AbCdEf123456GhIj' });
    expect((await req('GET', '/api/v1/site')).json().telegramGroupUrl).toBe('https://t.me/joinchat/AbCdEf123456GhIj');
    expect((await req('GET', '/api/admin/settings', { token: adminToken })).json().telegramGroupUrl).toBe('https://t.me/joinchat/AbCdEf123456GhIj');
    await put(null);
    expect((await req('GET', '/api/v1/site')).json().telegramGroupUrl).toBeNull();
  });
});

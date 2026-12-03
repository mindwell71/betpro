import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemorySender, SMS_SENDER } from '../src/sms/sms';
import { hashPassword } from '../src/common/password';
import { SettingsService } from '../src/settings/settings.module';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let sms: MemorySender;
let adminToken: string;
let betting: BettingService;
let settingsSvc: SettingsService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const rid = () => `req-${Date.now()}-${++seq}`;

async function player(phone: string, referralCode?: string) {
  await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } });
  const code = /(\d{6})/.exec(sms.outbox.at(-1)!.text)![1];
  const res = await req('POST', '/api/v1/auth/verify-phone', { body: { phone, code } });
  const token = res.json().token as string;
  const me = (await req('GET', '/api/v1/me', { token })).json();
  return { token, id: me.id as number };
}

async function deposit(userId: number, usd: number) {
  const res = await req('POST', `/api/admin/players/${userId}/wallet`, { token: adminToken, body: { type: 'deposit', amountUsd: usd, note: 'cash at office', requestId: rid() } });
  expect(res.statusCode).toBe(201);
  return res.json();
}

/** A scheduled match tomorrow with 1X2 (2.00 / 3.00 / 4.00) and Over/Under 2.5 (1.80 / 2.00). */
async function match(name = 'A') {
  const db = handle.db;
  let [sport] = await db.select().from(sports);
  if (!sport) [sport] = await db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football' }).returning();
  const [c] = await db.insert(competitions).values({ sportId: sport!.id, name: 'League' }).returning();
  const [h, a] = await db.insert(teams).values([{ sportId: sport!.id, name: `${name} Home` }, { sportId: sport!.id, name: `${name} Away` }]).returning();
  const [e] = await db
    .insert(events)
    .values({ sportId: sport!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 86_400_000) })
    .returning();
  const [m1] = await db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
  const [m2] = await db.insert(markets).values({ eventId: e!.id, key: 'over_under_2_5', name: 'Total goals 2.5' }).returning();
  const sel = await db
    .insert(selections)
    .values([
      { marketId: m1!.id, label: '1', name: 'Home', odds: '2.000', sortOrder: 0 },
      { marketId: m1!.id, label: 'X', name: 'Draw', odds: '3.000', sortOrder: 1 },
      { marketId: m1!.id, label: '2', name: 'Away', odds: '4.000', sortOrder: 2 },
      { marketId: m2!.id, label: 'Over', name: 'Over 2.5', odds: '1.800', sortOrder: 0 },
      { marketId: m2!.id, label: 'Under', name: 'Under 2.5', odds: '2.000', sortOrder: 1 },
    ])
    .returning();
  const by = (label: string) => sel.find((s) => s.label === label)!;
  return { eventId: e!.id, home: by('1'), draw: by('X'), away: by('2'), over: by('Over'), under: by('Under') };
}

async function finish(eventId: number, home: number, away: number) {
  await handle.sql`update events set status = 'finished', home_score = ${home}, away_score = ${away}, regulation_home_score = ${home}, regulation_away_score = ${away} where id = ${eventId}`;
  return betting.settlePending();
}

const place = (token: string, legs: { selectionId: number; odds: number }[], stake: number, clientRequestId = rid()) =>
  req('POST', '/api/v1/tickets', { token, body: { selections: legs, stake, clientRequestId } });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', SMS_PROVIDER: 'memory', SMS_MAX_PER_IP_PER_HOUR: '100000', LIVE_BET_DELAY_SECONDS: '0.2' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  sms = app.get(SMS_SENDER);
  betting = app.get(BettingService);
  settingsSvc = app.get(SettingsService);
  wallet = app.get(WalletService);
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents,
    phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  sms.outbox.length = 0;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
  await settingsSvc.refresh();
});



const setOdds = (selectionId: number, odds: string) => handle.sql`update selections set odds = ${odds} where id = ${selectionId}`;
const balance = (id: number) => wallet.balanceCents(id);
const ticket = async (token: string, id: number) => (await req('GET', `/api/v1/tickets/${id}`, { token })).json();

/** Three matches; the home win priced at each of `odds`. */
async function matches(odds: [number, number, number]) {
  const ms = [await match('A'), await match('B'), await match('C')];
  for (let i = 0; i < 3; i++) await setOdds(ms[i]!.home.id, odds[i]!.toFixed(3));
  return ms;
}


const login = (phone: string, password: string) => req('POST', '/api/v1/auth/login', { body: { phone, password } });

describe('staff tools for player accounts', () => {
  it('log in as player: a look-only session; every change is refused except logging out', async () => {
    const p = await player('+263771800001');
    await deposit(p.id, 10);
    const r = await req('POST', `/api/admin/players/${p.id}/staff-session`, { token: adminToken });
    expect(r.statusCode).toBe(200);
    const { token, expiresAt } = r.json();
    expect(new Date(expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(30 * 60_000 + 5000);
    const me = (await req('GET', '/api/v1/me', { token })).json();
    expect(me).toMatchObject({ id: p.id, staffView: true });
    expect((await req('GET', '/api/v1/wallet', { token })).json().balanceCents).toBe(1000);
    // No bets, deposits, withdrawals or messages as the player.
    const m = await match('A');
    for (const [url, body] of [
      ['/api/v1/tickets', { selections: [{ selectionId: m.home.id, odds: 2 }], stake: 1, clientRequestId: rid() }],
      ['/api/v1/payments/withdrawals', { fullName: 'Test Player', ecocash: '0771234567', amountUsd: 1, clientRequestId: rid() }],
    ] as const) {
      const x = await req('POST', url, { token, body });
      expect(x.statusCode).toBe(403);
      expect(x.json().reason).toBe('staff_view');
    }
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    // The player's own session is unaffected.
    expect((await req('GET', '/api/v1/me', { token: p.token })).json().staffView).toBe(false);
    expect((await req('POST', '/api/v1/auth/logout', { token })).statusCode).toBe(204);
    expect((await req('GET', '/api/v1/me', { token })).statusCode).toBe(401);
    const [audit] = await handle.sql`select action from admin_audit_log where action = 'player.staff_view'`;
    expect(audit).toBeTruthy();
  });

  it('staff set a new or temporary password; the player is signed out and can log in with it', async () => {
    const p = await player('+263771800002');
    await handle.sql`update users set failed_logins = 5, locked_until = now() + interval '1 hour' where id = ${p.id}`;
    const weak = await req('POST', `/api/admin/players/${p.id}/password`, { token: adminToken, body: { password: 'short' } });
    expect(weak.statusCode).toBe(400);
    const set = await req('POST', `/api/admin/players/${p.id}/password`, { token: adminToken, body: { password: 'newpass123' } });
    expect(set.json()).toEqual({ temporaryPassword: null });
    expect((await req('GET', '/api/v1/me', { token: p.token })).statusCode).toBe(401); // signed out everywhere
    expect((await login('+263771800002', 'newpass123')).statusCode).toBe(200); // lock lifted too
    const temp = (await req('POST', `/api/admin/players/${p.id}/password`, { token: adminToken, body: {} })).json().temporaryPassword;
    expect(temp).toMatch(/^[A-HJ-NP-Za-km-np-z2-9]{4}(-[A-HJ-NP-Za-km-np-z2-9]{4}){3}$/);
    expect((await login('+263771800002', temp)).statusCode).toBe(200);
    expect((await login('+263771800002', 'newpass123')).statusCode).toBe(401);
  });

  it('staff correct the name and the phone number used to log in', async () => {
    const p = await player('+263771800003');
    await player('+263771800004');
    const taken = await req('PATCH', `/api/admin/players/${p.id}/profile`, { token: adminToken, body: { phone: '+263771800004' } });
    expect(taken.json().reason).toBe('phone_taken');
    const r = await req('PATCH', `/api/admin/players/${p.id}/profile`, { token: adminToken, body: { fullName: 'Tendai Moyo', phone: '+263771800099' } });
    expect(r.json()).toEqual({ changed: ['fullName', 'phone', 'countryCode'] });
    expect((await login('+263771800099', 'goodpass123')).statusCode).toBe(200);
    expect((await login('+263771800003', 'goodpass123')).statusCode).toBe(401);
    const admin = (await req('GET', `/api/admin/players/${p.id}`, { token: adminToken })).json();
    expect(admin).toMatchObject({ fullName: 'Tendai Moyo', phone: '+263771800099' });
  });

  it('read-only staff cannot use these tools; staff add and subtract funds with a note', async () => {
    const p = await player('+263771800005');
    await handle.db.insert(adminUsers).values({ email: 'viewer@example.com', passwordHash: await hashPassword('viewer-pass-12345'), role: 'viewer' });
    const viewer = (await req('POST', '/api/admin/auth/login', { body: { email: 'viewer@example.com', password: 'viewer-pass-12345' } })).json().token;
    expect((await req('POST', `/api/admin/players/${p.id}/staff-session`, { token: viewer })).statusCode).toBe(403);
    expect((await req('POST', `/api/admin/players/${p.id}/password`, { token: viewer, body: {} })).statusCode).toBe(403);
    expect((await req('PATCH', `/api/admin/players/${p.id}/profile`, { token: viewer, body: { fullName: 'X Y' } })).statusCode).toBe(403);
    // Add, then subtract.
    await req('POST', `/api/admin/players/${p.id}/wallet`, { token: adminToken, body: { type: 'credit', amountUsd: 7, note: 'goodwill', requestId: rid() } });
    await req('POST', `/api/admin/players/${p.id}/wallet`, { token: adminToken, body: { type: 'debit', amountUsd: 2, note: 'correction', requestId: rid() } });
    const w = (await req('GET', `/api/admin/players/${p.id}/wallet`, { token: adminToken })).json();
    expect(w).toMatchObject({ balanceCents: 500, bonusBalanceCents: 0 });
    expect((await req('POST', `/api/admin/players/${p.id}/wallet`, { token: adminToken, body: { type: 'debit', amountUsd: 6, note: 'too much', requestId: rid() } })).json().reason).toBe('insufficient_funds');
  });
});

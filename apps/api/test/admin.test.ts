import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  adminUsers,
  competitions,
  createDb,
  events,
  markets,
  eq,
  runMigrations,
  selections,
  sports,
  teams,
  type DbHandle,
} from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword, verifyPassword, passwordProblem } from '../src/common/password';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
const PASSWORD = 'correct-horse-42-battery';

let app: NestFastifyApplication;
let handle: DbHandle;
let passwordHash: string;

async function createAdmin(email: string, role: 'owner' | 'admin' | 'viewer') {
  await handle.db.insert(adminUsers).values({ email, passwordHash, role });
}

async function login(email: string, password = PASSWORD) {
  return app.inject({ method: 'POST', url: '/api/admin/auth/login', payload: { email, password } });
}

async function tokenFor(email: string) {
  const res = await login(email);
  expect(res.statusCode).toBe(200);
  return res.json().token as string;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 2 });
  await runMigrations(handle.db);
  passwordHash = await hashPassword(PASSWORD);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '10000', ADMIN_MAX_FAILED_LOGINS_PER_IP: '1000' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents, phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
});

describe('password hashing', () => {
  it('verifies the right password only', async () => {
    const h = await hashPassword('s3cret-password-xyz');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('s3cret-password-xyz', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });
  it('enforces minimum strength', () => {
    expect(passwordProblem('short1')).toMatch(/12/);
    expect(passwordProblem('onlyletterslonger')).toMatch(/numbers/);
    expect(passwordProblem('letters-and-123')).toBeNull();
  });
});

describe('admin login', () => {
  it('signs in, returns a session token and reports the admin', async () => {
    await createAdmin('boss@example.com', 'owner');
    const res = await login('BOSS@example.com ');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.admin).toMatchObject({ email: 'boss@example.com', role: 'owner' });
    const me = await app.inject({ method: 'GET', url: '/api/admin/me', headers: auth(body.token) });
    expect(me.json()).toMatchObject({ email: 'boss@example.com', role: 'owner' });
  });

  it('stores only a hash of the session token', async () => {
    await createAdmin('boss@example.com', 'owner');
    const token = await tokenFor('boss@example.com');
    const rows = await handle.sql`select token_hash from admin_sessions`;
    expect(rows[0]!.token_hash).not.toBe(token);
    expect(rows[0]!.token_hash).toHaveLength(64);
  });

  it('rejects wrong passwords and unknown emails with the same message', async () => {
    await createAdmin('boss@example.com', 'owner');
    const a = await login('boss@example.com', 'nope');
    const b = await login('ghost@example.com');
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json().message).toBe(b.json().message);
  });

  it('locks the account after 5 wrong passwords, even for the right one', async () => {
    await createAdmin('boss@example.com', 'owner');
    for (let i = 0; i < 4; i++) expect((await login('boss@example.com', 'bad')).json().reason).toBe('invalid');
    expect((await login('boss@example.com', 'bad')).json().reason).toBe('locked');
    const res = await login('boss@example.com');
    expect(res.statusCode).toBe(401);
    expect(res.json().reason).toBe('locked');
  });

  it('refuses disabled accounts', async () => {
    await handle.db.insert(adminUsers).values({ email: 'old@example.com', passwordHash, role: 'admin', active: false });
    expect((await login('old@example.com')).statusCode).toBe(401);
  });

  it('logout revokes the session', async () => {
    await createAdmin('boss@example.com', 'owner');
    const token = await tokenFor('boss@example.com');
    expect((await app.inject({ method: 'POST', url: '/api/admin/auth/logout', headers: auth(token) })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/api/admin/me', headers: auth(token) })).statusCode).toBe(401);
  });

  it('expired sessions are rejected', async () => {
    await createAdmin('boss@example.com', 'owner');
    const token = await tokenFor('boss@example.com');
    await handle.sql`update admin_sessions set expires_at = now() - interval '1 minute'`;
    expect((await app.inject({ method: 'GET', url: '/api/admin/me', headers: auth(token) })).statusCode).toBe(401);
  });

  it('changing the password requires the current one and signs out other sessions', async () => {
    await createAdmin('boss@example.com', 'owner');
    const t1 = await tokenFor('boss@example.com');
    const t2 = await tokenFor('boss@example.com');
    const bad = await app.inject({ method: 'POST', url: '/api/admin/me/password', headers: auth(t1), payload: { currentPassword: 'wrong', newPassword: 'brand-new-pass-99' } });
    expect(bad.statusCode).toBe(401);
    const weak = await app.inject({ method: 'POST', url: '/api/admin/me/password', headers: auth(t1), payload: { currentPassword: PASSWORD, newPassword: 'weak' } });
    expect(weak.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/api/admin/me/password', headers: auth(t1), payload: { currentPassword: PASSWORD, newPassword: 'brand-new-pass-99' } });
    expect(ok.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/api/admin/me', headers: auth(t1) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/admin/me', headers: auth(t2) })).statusCode).toBe(401);
    expect((await login('boss@example.com', 'brand-new-pass-99')).statusCode).toBe(200);
  });
});

describe('admin endpoints', () => {
  async function seedMatch() {
    const [s] = await handle.db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football' }).returning();
    const [c] = await handle.db.insert(competitions).values({ sportId: s!.id, name: 'Test League' }).returning();
    const [h, a] = await handle.db.insert(teams).values([{ sportId: s!.id, name: 'Home FC' }, { sportId: s!.id, name: 'Away FC' }]).returning();
    const [e] = await handle.db
      .insert(events)
      .values({ sportId: s!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 3_600_000) })
      .returning();
    const [m] = await handle.db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
    await handle.db.insert(selections).values([
      { marketId: m!.id, label: '1', name: 'Home', odds: '2.000', sortOrder: 0 },
      { marketId: m!.id, label: 'X', name: 'Draw', odds: '3.000', sortOrder: 1 },
      { marketId: m!.id, label: '2', name: 'Away', odds: '4.000', sortOrder: 2 },
    ]);
    return { sport: s!, event: e!, market: m! };
  }

  it('requires a session for every admin route', async () => {
    for (const url of ['/api/admin/stats', '/api/admin/sports', '/api/admin/events', '/api/admin/audit', '/api/admin/me']) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    }
    expect((await app.inject({ method: 'GET', url: '/api/admin/stats', headers: auth('made-up-token') })).statusCode).toBe(401);
  });

  it('lets admins feature a match, suspend a market and hide a sport — and logs it all', async () => {
    await createAdmin('ops@example.com', 'admin');
    const token = await tokenFor('ops@example.com');
    const { sport, event, market } = await seedMatch();

    const f = await app.inject({ method: 'PATCH', url: `/api/admin/events/${event.id}`, headers: auth(token), payload: { featured: true } });
    expect(f.json()).toEqual({ id: event.id, featured: true });
    const top = await app.inject({ method: 'GET', url: '/api/v1/matches?featured=true' });
    expect(top.json().data).toHaveLength(1);

    await app.inject({ method: 'PATCH', url: `/api/admin/markets/${market.id}`, headers: auth(token), payload: { open: false } });
    const detail = (await app.inject({ method: 'GET', url: `/api/admin/events/${event.id}`, headers: auth(token) })).json();
    expect(detail.markets[0].open).toBe(false);
    // Its only market is suspended: the match stays listed, with no prices to bet on.
    const listed = (await app.inject({ method: 'GET', url: '/api/v1/matches' })).json().data;
    expect(listed).toHaveLength(1);
    expect(listed[0].mainMarket).toBeNull();
    await app.inject({ method: 'PATCH', url: `/api/admin/markets/${market.id}`, headers: auth(token), payload: { open: true } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/matches' })).json().data[0].mainMarket).not.toBeNull();

    await app.inject({ method: 'PATCH', url: `/api/admin/sports/${sport.id}`, headers: auth(token), payload: { active: false } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/sports' })).json().data).toHaveLength(0);
    expect((await app.inject({ method: 'GET', url: '/api/v1/matches' })).json().data).toHaveLength(0);

    const audit = (await app.inject({ method: 'GET', url: '/api/admin/audit', headers: auth(token) })).json();
    expect(audit.data.map((r: { action: string }) => r.action)).toEqual(['sport.update', 'market.open', 'market.suspend', 'event.update', 'auth.login']);
    expect(audit.data[0].adminEmail).toBe('ops@example.com');
  });

  it('viewers can read but not change anything', async () => {
    await createAdmin('view@example.com', 'viewer');
    const token = await tokenFor('view@example.com');
    const { event } = await seedMatch();
    expect((await app.inject({ method: 'GET', url: '/api/admin/events', headers: auth(token) })).statusCode).toBe(200);
    const res = await app.inject({ method: 'PATCH', url: `/api/admin/events/${event.id}`, headers: auth(token), payload: { featured: true } });
    expect(res.statusCode).toBe(403);
  });

  it('reports stats and paginates/searches matches', async () => {
    await createAdmin('ops@example.com', 'admin');
    const token = await tokenFor('ops@example.com');
    await seedMatch();
    const stats = (await app.inject({ method: 'GET', url: '/api/admin/stats', headers: auth(token) })).json();
    expect(stats).toMatchObject({ events: { scheduled: 1, live: 0 }, activeSports: 1, openMarkets: 1, activeAdmins: 1 });
    const found = (await app.inject({ method: 'GET', url: '/api/admin/events?search=home', headers: auth(token) })).json();
    expect(found.total).toBe(1);
    expect(found.data[0]).toMatchObject({ openMarkets: 1, totalMarkets: 1 });
    const none = (await app.inject({ method: 'GET', url: '/api/admin/events?search=%25zzz', headers: auth(token) })).json();
    expect(none.total).toBe(0);
  });

  it('counts matches per sport and league correctly', async () => {
    await createAdmin('ops@example.com', 'admin');
    const token = await tokenFor('ops@example.com');
    const { sport } = await seedMatch();
    const [c2] = await handle.db.insert(competitions).values({ sportId: sport.id, name: 'Second League' }).returning();
    const [t1, t2] = await handle.db.insert(teams).values([{ sportId: sport.id, name: 'C FC' }, { sportId: sport.id, name: 'D FC' }]).returning();
    await handle.db.insert(events).values([
      { sportId: sport.id, competitionId: c2!.id, homeTeamId: t1!.id, awayTeamId: t2!.id, startsAt: new Date() },
      { sportId: sport.id, competitionId: c2!.id, homeTeamId: t2!.id, awayTeamId: t1!.id, startsAt: new Date() },
    ]);
    await handle.db.insert(sports).values({ slug: 'tennis', name: 'Tennis', icon: 'tennis' });
    const sportsRes = (await app.inject({ method: 'GET', url: '/api/admin/sports', headers: auth(token) })).json().data;
    expect(Object.fromEntries(sportsRes.map((s: { slug: string; eventCount: number }) => [s.slug, s.eventCount]))).toEqual({ football: 3, tennis: 0 });
    const comps = (await app.inject({ method: 'GET', url: '/api/admin/competitions', headers: auth(token) })).json().data;
    expect(Object.fromEntries(comps.map((c: { name: string; eventCount: number }) => [c.name, c.eventCount]))).toEqual({ 'Test League': 1, 'Second League': 2 });
  });

  it('top leagues: search leagues, star one, and its matches join Top matches', async () => {
    await createAdmin('ops@example.com', 'admin');
    const token = await tokenFor('ops@example.com');
    const { event } = await seedMatch();
    const [ev] = await handle.db.select().from(events).where(eq(events.id, event.id));
    await handle.db.update(competitions).set({ countryName: 'Testland' }).where(eq(competitions.id, ev!.competitionId));
    await handle.db.insert(competitions).values({ sportId: ev!.sportId, name: 'Other Cup', countryName: null });

    const found = (await app.inject({ method: 'GET', url: '/api/admin/competitions?search=testl', headers: auth(token) })).json();
    expect(found.data.map((c: { name: string }) => c.name)).toEqual(['Test League']);
    expect(found.countries).toEqual(['International', 'Testland']);
    const intl = (await app.inject({ method: 'GET', url: '/api/admin/competitions?country=International', headers: auth(token) })).json();
    expect(intl.data.map((c: { name: string }) => c.name)).toEqual(['Other Cup']);

    expect((await app.inject({ method: 'GET', url: '/api/v1/matches?featured=true' })).json().data).toHaveLength(0);
    const r = await app.inject({ method: 'PATCH', url: `/api/admin/competitions/${ev!.competitionId}`, headers: auth(token), payload: { top: true, topOrder: 1 } });
    expect(r.json()).toMatchObject({ top: true, topOrder: 1 });
    expect((await app.inject({ method: 'GET', url: '/api/v1/matches?featured=true' })).json().data).toHaveLength(1);
    const top = (await app.inject({ method: 'GET', url: '/api/admin/competitions?top=1', headers: auth(token) })).json();
    expect(top.total).toBe(1);
    expect((await app.inject({ method: 'GET', url: '/api/v1/competitions' })).json().data[0]).toMatchObject({ name: 'Test League', top: true });
  });

  it('validates input and returns 404 for missing records', async () => {
    await createAdmin('ops@example.com', 'admin');
    const token = await tokenFor('ops@example.com');
    expect((await app.inject({ method: 'PATCH', url: '/api/admin/events/999', headers: auth(token), payload: { featured: true } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PATCH', url: '/api/admin/events/1', headers: auth(token), payload: { featured: 'yes' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/admin/sports/1', headers: auth(token), payload: {} })).statusCode).toBe(400);
  });
});

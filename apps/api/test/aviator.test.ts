import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, createDb, runMigrations, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
const SECRET = 'aviator-test-secret-0123456789abcdef0123';
let app: NestFastifyApplication;
let handle: DbHandle;
let wallet: WalletService;
let adminToken: string;
let seq = 0;

/** A stand-in for the Aviator game service's host API (checks our signatures). */
let gameServer: Server;
let gameSettings: Record<string, unknown> = { enabled: true, display_name: 'Aviator', house_edge_percent: '3.00', min_bet: '0.10', max_bet: '100.00', max_win: '10000.00', max_multiplier: '1000.00', round_stake_limit: '5000.00', betting_seconds: 6, chat_enabled: true, updated_at: null };
const gameCalls: string[] = [];
function sign(ts: string, method: string, path: string, raw: string) {
  return createHmac('sha256', SECRET).update(`${ts}.${method}.${path}.`).update(raw).digest('hex');
}

const req = (method: 'GET' | 'POST' | 'PUT', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });

/** The game calling our wallet, signed like the game signs. */
async function game(op: string, body: Record<string, unknown>, opts: { badSig?: boolean } = {}) {
  const raw = JSON.stringify(body);
  const path = `/api/aviator/wallet/${op}`;
  const ts = String(Math.floor(Date.now() / 1000));
  return app.inject({ method: 'POST', url: path, payload: raw, headers: { 'content-type': 'application/json', 'x-aviator-timestamp': ts, 'x-aviator-signature': opts.badSig ? 'x'.repeat(64) : sign(ts, 'POST', path, raw) } });
}

async function player(phone: string) {
  const res = await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Tendai Moyo' } });
  const token = res.json().token as string;
  const me = (await req('GET', '/api/v1/me', { token })).json();
  return { token, id: me.id as number };
}

beforeAll(async () => {
  gameServer = createServer((rq, rs) => {
    let raw = '';
    rq.on('data', (c) => (raw += c));
    rq.on('end', () => {
      const ts = String(rq.headers['x-aviator-timestamp']);
      if (rq.headers['x-aviator-signature'] !== sign(ts, rq.method!, rq.url!, raw)) {
        rs.writeHead(403).end('{"detail":"bad signature"}');
        return;
      }
      gameCalls.push(`${rq.method} ${rq.url}`);
      const json = (code: number, b: unknown) => rs.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(b));
      if (rq.url === '/host/v1/sessions/') return json(201, { launch_url: `http://game.test/#code=abc-${JSON.parse(raw).player_id}-${JSON.parse(raw).username}`, expires_in: 60 });
      if (rq.url === '/host/v1/settings/' && rq.method === 'GET') return json(200, gameSettings);
      if (rq.url === '/host/v1/settings/' && rq.method === 'PUT') {
        const b = JSON.parse(raw);
        if (Number(b.house_edge_percent) > 50) return json(400, { detail: 'Invalid settings.', fields: { house_edge_percent: ['Between 0% and 50%.'] } });
        gameSettings = { ...gameSettings, ...b };
        return json(200, gameSettings);
      }
      if (rq.url?.startsWith('/host/v1/stats/')) return json(200, { rounds: 10, bets: 4, stake: '20.00', payout: '15.00', ggr: '5.00' });
      if (rq.url === '/host/v1/status/') return json(200, { enabled: true, running: true, round_id: 9, wallet: { pending: 0, stuck: 0, oldest_seconds: 0 } });
      json(404, { detail: 'no' });
    });
  });
  await new Promise<void>((r) => gameServer.listen(0, '127.0.0.1', r));
  const port = (gameServer.address() as AddressInfo).port;
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', AVIATOR_GAME_URL: `http://127.0.0.1:${port}`, AVIATOR_HOST_SECRET: SECRET }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  wallet = app.get(WalletService);
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
  gameServer?.close();
});
beforeEach(async () => {
  await handle.sql`truncate casino_transactions, ledger_entries, ledger_transactions, wallet_accounts, users, admin_audit_log, admin_sessions, admin_users restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'owner' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});

async function fund(userId: number, usd: number) {
  const r = await req('POST', `/api/admin/players/${userId}/wallet`, { token: adminToken, body: { type: 'deposit', amountUsd: usd, note: 'cash', requestId: `req-${Date.now()}-${++seq}` } });
  expect(r.statusCode, r.body).toBe(201);
}

describe('our Aviator game', () => {
  it('wallet: stakes, wins and refunds move money once; signatures are checked', async () => {
    const p = await player('+263771700001');
    await fund(p.id, 10);
    const base = { player_id: String(p.id), currency: 'USD', round_id: 7, bet_id: 1 };
    expect((await game('balance', { player_id: String(p.id), currency: 'USD' }, { badSig: true })).statusCode).toBe(401);
    expect((await game('balance', { player_id: String(p.id), currency: 'USD' })).json()).toEqual({ status: 'ok', balance: '10.00' });

    const d1 = await game('debit', { ...base, transaction_id: 'd1', amount: '4.00' });
    expect(d1.json()).toEqual({ status: 'ok', balance: '6.00' });
    expect((await game('debit', { ...base, transaction_id: 'd1', amount: '4.00' })).json()).toEqual({ status: 'ok', balance: '6.00' }); // repeat
    expect((await game('debit', { ...base, transaction_id: 'd-big', amount: '50.00' })).statusCode).toBe(402);
    expect((await game('debit', { ...base, transaction_id: 'd-big', amount: '50.00' })).json()).toEqual({ code: 'INSUFFICIENT_FUNDS' });

    // A win (stake included), paid once.
    expect((await game('credit', { ...base, transaction_id: 'c1', debit_transaction_id: 'd1', amount: '9.20' })).json()).toEqual({ status: 'ok', balance: '15.20' });
    expect((await game('credit', { ...base, transaction_id: 'c1', debit_transaction_id: 'd1', amount: '9.20' })).json()).toEqual({ status: 'ok', balance: '15.20' });

    // A refund returns what its bet took, once.
    await game('debit', { ...base, transaction_id: 'd2', amount: '2.00' });
    expect((await game('rollback', { ...base, transaction_id: 'r2', debit_transaction_id: 'd2', amount: '2.00' })).json()).toEqual({ status: 'ok', balance: '15.20' });
    expect((await game('rollback', { ...base, transaction_id: 'r2b', debit_transaction_id: 'd2', amount: '2.00' })).json()).toEqual({ status: 'ok', balance: '15.20' });

    // A refund for a bet we never saw: nothing moves, and that bet is refused if it comes later.
    expect((await game('rollback', { ...base, transaction_id: 'r3', debit_transaction_id: 'd3', amount: '5.00' })).json()).toEqual({ status: 'ok', balance: '15.20' });
    expect((await game('debit', { ...base, transaction_id: 'd3', amount: '5.00' })).statusCode).toBe(409);
    expect(await wallet.balanceCents(p.id)).toBe(1520);
    expect(await wallet.ledgerIsBalanced()).toBe(true);

    // Blocked players: bets refused, wins still paid.
    await handle.sql`update users set status = 'suspended' where id = ${p.id}`;
    expect((await game('debit', { ...base, transaction_id: 'd4', amount: '1.00' })).json()).toEqual({ code: 'PLAYER_BLOCKED' });
    expect((await game('credit', { ...base, transaction_id: 'c5', debit_transaction_id: 'd9', amount: '1.00' })).json().status).toBe('ok');
    await handle.sql`update users set status = 'active' where id = ${p.id}`;

    // It shows as Aviator in the player's casino bets.
    const hist = (await req('GET', '/api/v1/casino/history', { token: p.token })).json();
    expect(hist.data.find((r: { round: string }) => r.round === '7')).toMatchObject({ game: 'Aviator', stakeCents: 600, winCents: 1020, refundCents: 200, result: 'won' });
  });

  it('players get a one-time game address; staff see and change its settings (house edge)', async () => {
    const p = await player('+263771700002');
    expect((await req('POST', '/api/v1/aviator/launch')).statusCode).toBe(401);
    const l = await req('POST', '/api/v1/aviator/launch', { token: p.token });
    expect(l.statusCode, l.body).toBe(200);
    expect(l.json().url).toBe(`http://game.test/#code=abc-${p.id}-Tendai`);
    expect((await req('GET', '/api/v1/aviator')).json()).toEqual({ enabled: true, name: 'Aviator' });

    const ov = (await req('GET', '/api/admin/aviator', { token: adminToken })).json();
    expect(ov).toMatchObject({ configured: true, settings: { house_edge_percent: '3.00' }, status: { running: true }, last24h: { ggr: '5.00' } });
    const saved = await req('PUT', '/api/admin/aviator/settings', { token: adminToken, body: { house_edge_percent: '4.5', max_bet: '50', display_name: 'Sky Pilot' } });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toMatchObject({ house_edge_percent: '4.5', max_bet: '50', display_name: 'Sky Pilot' });
    const bad = await req('PUT', '/api/admin/aviator/settings', { token: adminToken, body: { house_edge_percent: '60' } });
    expect(bad.statusCode).toBe(503);
    expect(bad.json().message).toContain('Between 0% and 50%');
    const [log] = await handle.sql`select action from admin_audit_log where action = 'aviator.settings'`;
    expect(log).toBeTruthy();

    // The owner hides it from the website: the lobby does not show it and it cannot be opened.
    expect((await req('PUT', '/api/admin/aviator/visible', { token: adminToken, body: { visible: false } })).json()).toEqual({ visible: false });
    expect((await req('GET', '/api/v1/aviator')).json().enabled).toBe(false);
    expect((await req('POST', '/api/v1/aviator/launch', { token: p.token })).json().reason).toBe('aviator_hidden');
    expect((await req('GET', '/api/admin/aviator', { token: adminToken })).json().visible).toBe(false);
    await req('PUT', '/api/admin/aviator/visible', { token: adminToken, body: { visible: true } });
    expect((await req('GET', '/api/v1/aviator')).json().enabled).toBe(true);
    await handle.sql`delete from app_settings where key = 'own_aviator'`;
  });
});

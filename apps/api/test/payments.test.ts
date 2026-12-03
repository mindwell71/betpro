import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemorySender, SMS_SENDER } from '../src/sms/sms';
import { hashPassword } from '../src/common/password';
import { SettingsService } from '../src/settings/settings.module';
import { BettingService } from '../src/betting/betting.service';
import { PaymentsService } from '../src/payments/payments.service';
import { SecretsService } from '../src/secrets/secrets.service';
import { forgetSignStyles, formatAmount, paynowHash, parsePairs, type SignStyle } from '../src/payments/paynow.client';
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
  const res = await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } });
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
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', SMS_PROVIDER: 'memory', SMS_MAX_PER_IP_PER_HOUR: '100000', LIVE_BET_DELAY_SECONDS: '0.2', PUBLIC_SITE_URL: 'https://bet.example' }));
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
  await handle.sql`truncate app_secrets, payments, withdrawals, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents,
    phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  sms.outbox.length = 0;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
  await settingsSvc.refresh();
});




const KEY = '3e9fed89-60e1-4ce5-ab6e-6b1eb2d4f977';
const POLL = 'https://www.paynow.co.zw/Interface/CheckPayment/?guid=6a0e5f3b-1234';
const sign = (pairs: [string, string][]) => new URLSearchParams([...pairs, ['hash', paynowHash(pairs, KEY)]]).toString();

/** A stand-in for Paynow that answers like the real service (signed URL-encoded replies). */
class FakePaynow {
  requests: { url: string; pairs: [string, string][] }[] = [];
  status = 'Sent';
  paidAmount: string | null = null;
  badHash = false;
  /** How this Paynow account computes hashes (the SDKs differ), and whether our key is simply wrong. */
  style: Pick<SignStyle, 'keyCase' | 'amount'> = { keyCase: 'lower', amount: 'plain' };
  key = KEY;
  fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const pairs = parsePairs(String(init?.body ?? ''));
    this.requests.push({ url: u, pairs });
    let reply: string;
    if (u.endsWith('/interface/remotetransaction') || u.endsWith('/interface/initiatetransaction')) {
      // Paynow refuses requests whose hash is wrong.
      const cents = Math.round(Number(pairs.find(([k]) => k === 'amount')![1]) * 100);
      const seen = pairs.map(([k, v]): [string, string] => [k, k === 'amount' ? formatAmount(cents, this.style.amount) : v]);
      const want = paynowHash(seen, this.key, { keyCase: this.style.keyCase });
      if (pairs.find(([k]) => k === 'hash')?.[1] !== want) reply = new URLSearchParams({ status: 'Error', error: `Invalid Hash. Hash should start with: ${want.slice(0, 6)}` }).toString();
      else if (u.endsWith('remotetransaction')) reply = sign([['status', 'Ok'], ['instructions', 'Dial *151*2*4# and enter your PIN'], ['paynowreference', '998877'], ['pollurl', POLL]]);
      else reply = sign([['status', 'Ok'], ['browserurl', 'https://www.paynow.co.zw/Payment/ConfirmPayment/998877'], ['pollurl', POLL]]);
    } else if (u === POLL) {
      const ref = this.lastReference();
      const pairs2: [string, string][] = [['reference', ref], ['paynowreference', '998877'], ['amount', this.paidAmount ?? this.lastAmount()], ['status', this.status], ['pollurl', POLL]];
      reply = this.badHash ? new URLSearchParams([...pairs2, ['hash', 'ABC']]).toString() : sign(pairs2);
    } else throw new Error(`unexpected ${u}`);
    return new Response(reply, { status: 200 });
  };
  lastStart() {
    return [...this.requests].reverse().find((r) => r.url.includes('/interface/'))!;
  }
  lastReference() {
    return this.lastStart().pairs.find(([k]) => k === 'reference')![1];
  }
  lastAmount() {
    return this.lastStart().pairs.find(([k]) => k === 'amount')![1];
  }
}

let fake: FakePaynow;
let pay: PaymentsService;
async function keys() {
  const [a] = await handle.sql`select id from admin_users limit 1`;
  await app.get(SecretsService).setMany({ PAYNOW_INTEGRATION_ID: '12345', PAYNOW_INTEGRATION_KEY: KEY, PAYNOW_AUTH_EMAIL: 'merchant@bet.example' }, a!.id);
}
beforeEach(async () => {
  forgetSignStyles();
  fake = new FakePaynow();
  pay = app.get(PaymentsService);
  (pay as unknown as { fetchFn: typeof fetch }).fetchFn = fake.fetch as typeof fetch;
  await keys();
});
const startDeposit = (token: string, body: Record<string, unknown>) => req('POST', '/api/v1/payments/deposits', { token, body });
const depositStatus = async (token: string, id: number) => {
  await handle.sql`update payments set last_checked_at = null where id = ${id}`; // skip the 5-second wait between checks
  return (await req('GET', `/api/v1/payments/deposits/${id}`, { token })).json();
};

describe('Paynow deposits', () => {
  it('EcoCash: the player approves on the phone; credited once Paynow says Paid', async () => {
    const p = await player('+263771400001');
    const r = await startDeposit(p.token, { method: 'ecocash', amountUsd: 10, phone: '0771 234 567' });
    expect(r.statusCode).toBe(201);
    const d = r.json();
    expect(d).toMatchObject({ status: 'pending', method: 'ecocash', amountCents: 1000, reference: `BPSD${d.id}`, instructions: 'Dial *151*2*4# and enter your PIN' });
    // What Paynow received: the documented fields, in order, signed with the integration key.
    const sent = fake.lastStart();
    expect(sent.url).toBe('https://www.paynow.co.zw/interface/remotetransaction');
    expect(sent.pairs.map(([k]) => k)).toEqual(['resulturl', 'returnurl', 'reference', 'amount', 'id', 'additionalinfo', 'authemail', 'phone', 'method', 'status', 'hash']);
    expect(Object.fromEntries(sent.pairs)).toMatchObject({ resulturl: 'https://bet.example/api/v1/payments/paynow/result', amount: '10', id: '12345', authemail: 'merchant@bet.example', phone: '0771234567', method: 'ecocash', status: 'Message' });

    // Still waiting on the phone: nothing credited.
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'pending' });
    expect(await wallet.balanceCents(p.id)).toBe(0);

    fake.status = 'Paid';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'paid' });
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    const [n] = await handle.sql`select body from notifications where user_id = ${p.id} and kind = 'deposit'`;
    expect(n!.body).toContain('$10.00 has been added');
    // Checked again (page refresh, worker, result URL): never credited twice.
    await pay.check(d.id);
    await pay.checkPending();
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('the result URL only triggers a check; a message with a wrong hash is ignored', async () => {
    const p = await player('+263771400002');
    const d = (await startDeposit(p.token, { method: 'onemoney', amountUsd: 5, phone: '0712345678' })).json();
    fake.status = 'Paid';
    const before = fake.requests.length;
    const forged = new URLSearchParams([['reference', d.reference], ['amount', '5.00'], ['status', 'Paid'], ['hash', 'NOTVALID']]).toString();
    const bad = await app.inject({ method: 'POST', url: '/api/v1/payments/paynow/result', payload: forged, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(bad.statusCode).toBe(200);
    expect(fake.requests.length).toBe(before); // not even checked
    expect(await wallet.balanceCents(p.id)).toBe(0);

    const genuine = sign([['reference', d.reference], ['paynowreference', '998877'], ['amount', '5.00'], ['status', 'Paid'], ['pollurl', POLL]]);
    await app.inject({ method: 'POST', url: '/api/v1/payments/paynow/result', payload: genuine, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(fake.requests.at(-1)!.url).toBe(POLL); // confirmed with Paynow first
    expect(await wallet.balanceCents(p.id)).toBe(500);
  });

  it('never credits a different amount, an unsigned status, or a cancelled payment', async () => {
    const p = await player('+263771400003');
    const d = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 20, phone: '0781234567' })).json();
    fake.status = 'Paid';
    fake.paidAmount = '2.00';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'pending' });
    const [row] = await handle.sql`select error from payments where id = ${d.id}`;
    expect(row!.error).toContain('$2.00');
    fake.paidAmount = null;
    fake.badHash = true;
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'pending' });
    expect(await wallet.balanceCents(p.id)).toBe(0);
    fake.badHash = false;
    fake.status = 'Cancelled';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'cancelled' });
    fake.status = 'Paid';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'cancelled' }); // closed for good
    expect(await wallet.balanceCents(p.id)).toBe(0);
  });

  it('"Invalid Hash": finds the signing style Paynow expects from its hint, and remembers it', async () => {
    fake.style = { keyCase: 'asis', amount: 'fixed' };
    fake.key = KEY.toUpperCase();
    await app.get(SecretsService).setMany({ PAYNOW_INTEGRATION_KEY: KEY.toUpperCase() }, (await handle.sql`select id from admin_users limit 1`)[0]!.id);
    const p = await player('+263771400009');
    const d = await startDeposit(p.token, { method: 'ecocash', amountUsd: 10, phone: '0771234567' });
    expect(d.statusCode).toBe(201);
    expect(fake.requests.filter((r) => r.url.includes('/interface/'))).toHaveLength(2); // refused once, then accepted
    expect(Object.fromEntries(fake.lastStart().pairs).amount).toBe('10.00');
    await startDeposit(p.token, { method: 'ecocash', amountUsd: 2, phone: '0771234567' });
    expect(fake.requests.filter((r) => r.url.includes('/interface/'))).toHaveLength(3); // learned: right first time
  });

  it('a wrong Integration Key: players get a plain message, staff see what to fix', async () => {
    fake.key = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const p = await player('+263771400010');
    const r = await startDeposit(p.token, { method: 'ecocash', amountUsd: 1, phone: '0771234567' });
    expect(r.json()).toMatchObject({ reason: 'payments_misconfigured', message: expect.stringContaining('not available right now') });
    const admin = (await req('GET', '/api/admin/payments/deposits', { token: adminToken })).json();
    expect(admin.data[0].error).toContain('Integration Key does not match the Integration ID');
    expect(admin.data[0].error).toContain('Integration ID 12345, key of 36 characters (3e9f…f977)');
    expect(admin.data[0].error).not.toContain(KEY); // never the whole key
    expect((await req('GET', `/api/v1/payments/deposits/${admin.data[0].id}`, { token: p.token })).json().error).not.toContain('Integration');
    const t = (await req('POST', '/api/admin/integrations/test/payments', { token: adminToken })).json();
    expect(t.ok).toBe(false);
    expect(t.message).toContain('Keys & integrations');
  });

  it('card payments open the Paynow checkout page', async () => {
    const p = await player('+263771400004');
    const d = (await startDeposit(p.token, { method: 'card', amountUsd: 25 })).json();
    expect(fake.lastStart().url).toBe('https://www.paynow.co.zw/interface/initiatetransaction');
    expect(fake.lastStart().pairs.map(([k]) => k)).toEqual(['resulturl', 'returnurl', 'reference', 'amount', 'id', 'additionalinfo', 'authemail', 'status', 'hash']);
    expect(d.redirectUrl).toBe('https://www.paynow.co.zw/Payment/ConfirmPayment/998877');
    expect(Object.fromEntries(fake.lastStart().pairs).returnurl).toBe(`https://bet.example/deposit?payment=${d.id}`);
  });

  it('checks numbers, limits and settings; unpaid deposits expire', async () => {
    const p = await player('+263771400005');
    expect((await startDeposit(p.token, { method: 'onemoney', amountUsd: 5, phone: '0771234567' })).json().reason).toBe('bad_phone'); // an Econet number
    expect((await startDeposit(p.token, { method: 'ecocash', amountUsd: 0.5, phone: '0771234567' })).json().reason).toBe('amount_too_low');
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { depositInnbucks: false } });
    expect((await startDeposit(p.token, { method: 'innbucks', amountUsd: 5, phone: '0771234567' })).json().reason).toBe('method_unavailable');
    expect((await req('GET', '/api/v1/payments/options')).json()).toMatchObject({ depositsAvailable: true, methods: ['ecocash', 'onemoney', 'card'] });

    const d = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' })).json();
    await handle.sql`update payments set created_at = now() - interval '25 hours' where id = ${d.id}`;
    expect(await pay.checkPending()).toMatchObject({ expired: 1 });
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'expired' });

    // Without the keys, online deposits are switched off.
    const [a] = await handle.sql`select id from admin_users limit 1`;
    await app.get(SecretsService).setMany({ PAYNOW_INTEGRATION_KEY: null }, a!.id);
    expect((await req('GET', '/api/v1/payments/options')).json()).toMatchObject({ depositsAvailable: false, methods: [] });
    expect((await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' })).json().reason).toBe('payments_not_ready');
  });

  it('a refused request (e.g. wrong key) fails cleanly and nothing is pending', async () => {
    const [a] = await handle.sql`select id from admin_users limit 1`;
    await app.get(SecretsService).setMany({ PAYNOW_INTEGRATION_KEY: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }, a!.id);
    const p = await player('+263771400006');
    const r = await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' });
    expect(r.statusCode).toBe(400);
    expect(r.json().reason).toBe('payments_misconfigured');
    const [row] = await handle.sql`select status, error from payments`;
    expect(row!.status).toBe('failed');
    expect(row!.error).toContain('Integration Key does not match');
  });
});

describe('EcoCash withdrawals', () => {
  const withdraw = (token: string, body: Record<string, unknown>) => req('POST', '/api/v1/payments/withdrawals', { token, body: { clientRequestId: rid(), ...body } });

  it('the amount is held at once; staff approve after sending it, or reject and it comes back', async () => {
    const p = await player('+263771500001');
    await deposit(p.id, 30);
    const r = await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '0771 234 567', amountUsd: 12.5 });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ status: 'pending', amountCents: 1250, ecocashNumber: '+263771234567', fullName: 'Tendai Moyo' });
    expect(await wallet.balanceCents(p.id)).toBe(1750); // held: can't be bet

    const list = (await req('GET', '/api/admin/payments/withdrawals?status=pending', { token: adminToken })).json();
    expect(list.pending).toEqual({ count: 1, amountCents: 1250 });
    const approve = await req('POST', `/api/admin/payments/withdrawals/${r.json().id}/approve`, { token: adminToken, body: { note: 'MP241202.1234.A00001' } });
    expect(approve.json()).toMatchObject({ status: 'paid' });
    expect(await wallet.balanceCents(p.id)).toBe(1750);
    expect((await req('POST', `/api/admin/payments/withdrawals/${r.json().id}/reject`, { token: adminToken, body: {} })).json().reason).toBe('already_decided');
    const [n] = await handle.sql`select body from notifications where user_id = ${p.id} and kind = 'withdrawal'`;
    expect(n!.body).toContain('$12.50 has been sent to your EcoCash');

    const r2 = await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '0771234567', amountUsd: 5 });
    expect(await wallet.balanceCents(p.id)).toBe(1250);
    await req('POST', `/api/admin/payments/withdrawals/${r2.json().id}/reject`, { token: adminToken, body: { note: 'Name does not match EcoCash' } });
    expect(await wallet.balanceCents(p.id)).toBe(1750); // returned
    const mine = (await req('GET', '/api/v1/payments/withdrawals', { token: p.token })).json();
    expect(mine.map((w: { status: string }) => w.status)).toEqual(['rejected', 'paid']);
    expect(mine[0].note).toBe('Name does not match EcoCash');
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('refuses more than the balance, non-EcoCash numbers and amounts outside the limits; a double tap makes one request', async () => {
    const p = await player('+263771500002');
    await deposit(p.id, 10);
    expect((await withdraw(p.token, { fullName: 'Rudo Banda', ecocash: '0771234567', amountUsd: 11 })).json().reason).toBe('insufficient_funds');
    expect((await withdraw(p.token, { fullName: 'Rudo Banda', ecocash: '0712345678', amountUsd: 5 })).json().reason).toBe('bad_phone');
    expect((await withdraw(p.token, { fullName: 'Rudo Banda', ecocash: '0771234567', amountUsd: 0.5 })).json().reason).toBe('amount_too_low');
    expect((await withdraw(p.token, { fullName: 'R', ecocash: '0771234567', amountUsd: 5 })).statusCode).toBe(400);
    const body = { fullName: 'Rudo Banda', ecocash: '0771234567', amountUsd: 4, clientRequestId: 'same-request-1234' };
    const a = (await req('POST', '/api/v1/payments/withdrawals', { token: p.token, body })).json();
    const b = (await req('POST', '/api/v1/payments/withdrawals', { token: p.token, body })).json();
    expect(a.id).toBe(b.id);
    expect(await wallet.balanceCents(p.id)).toBe(600);
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { withdrawalsEnabled: false } });
    expect((await withdraw(p.token, { fullName: 'Rudo Banda', ecocash: '0771234567', amountUsd: 1 })).json().reason).toBe('withdrawals_disabled');
  });
});

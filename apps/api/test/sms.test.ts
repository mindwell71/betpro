import { describe, expect, it, vi } from 'vitest';
import { AfricasTalkingSender, BeemSender, ConfiguredSmsSender, SmsError, SmsPopSender, TwilioSender } from '../src/sms/sms';
import { loadConfig } from '../src/config';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe("Africa's Talking", () => {
  it('sends the documented request and accepts status 101', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(201, { SMSMessageData: { Recipients: [{ status: 'Success', statusCode: 101 }] } }));
    await new AfricasTalkingSender({ username: 'betpro', apiKey: 'k', senderId: 'BETPROSTAR', sandbox: false }, fetchMock).send('+254712345678', 'hi');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.africastalking.com/version1/messaging');
    expect(init.headers.apiKey).toBe('k');
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ username: 'betpro', to: '+254712345678', message: 'hi', from: 'BETPROSTAR' });
  });
  it('uses the sandbox URL when asked', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(201, { SMSMessageData: { Recipients: [{ statusCode: 102 }] } }));
    await new AfricasTalkingSender({ username: 'sandbox', apiKey: 'k', sandbox: true }, fetchMock).send('+254712345678', 'hi');
    expect(fetchMock.mock.calls[0]![0]).toContain('api.sandbox.africastalking.com');
  });
  it('treats rejected recipients as failures', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(201, { SMSMessageData: { Recipients: [{ status: 'InsufficientBalance', statusCode: 405 }] } }));
    await expect(new AfricasTalkingSender({ username: 'u', apiKey: 'k', sandbox: false }, fetchMock).send('+254712345678', 'hi')).rejects.toThrow(SmsError);
  });
});

describe('SMSPoP (Zimbabwe)', () => {
  const ok = { success: true, message: 'Campaign processed. 1 sent, 0 failed, 0 skipped.', data: { summary: { sent: 1, failed: 0, skipped: 0, credits_used: 1 }, contacts: [{ message_id: 102071, phone: '263771234567', status: 'sent' }] } };
  it('sends the documented request: Bearer token, JSON campaign to one number', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, ok));
    await new SmsPopSender({ token: 'tok', senderId: 'BETPROSTAR' }, fetchMock).send('+263771234567', '123456 is your BetProStar verification code.');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://smspop.co.zw/api/campaigns');
    expect(init.headers.authorization).toBe('Bearer tok');
    expect(init.headers.accept).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({ name: 'Account message', message: '123456 is your BetProStar verification code.', sender_id: 'BETPROSTAR', contact_import_method: 'manual', manual_contacts: '+263771234567' });
  });
  it('failed, skipped, no credit, bad token and too many requests are all errors', async () => {
    const send = (status: number, body: unknown) => new SmsPopSender({ token: 't', senderId: 'S12' }, vi.fn().mockResolvedValue(json(status, body))).send('+263771234567', 'x');
    await expect(send(200, { success: true, data: { contacts: [{ status: 'skipped', reason: 'Sender ID not approved on NetOne' }] } })).rejects.toThrow('Sender ID not approved on NetOne');
    await expect(send(200, { success: true, data: { contacts: [{ status: 'failed', reason: 'Network error' }] } })).rejects.toThrow(SmsError);
    await expect(send(402, { success: false, message: 'Insufficient credits. Please purchase more SMS credits.' })).rejects.toThrow('Insufficient credits');
    await expect(send(401, { message: 'Unauthenticated.' })).rejects.toThrow('Unauthenticated');
    await expect(send(429, { message: 'Too Many Attempts.' })).rejects.toThrow('busy');
    await expect(send(422, { success: false, message: 'No valid contacts provided.' })).rejects.toThrow('No valid contacts');
  });
  it('chosen in the admin panel with a token and sender ID', () => {
    const reader = (v: Record<string, string>) => ({ version: 1, get: (n: string) => v[n] });
    expect(new ConfiguredSmsSender(reader({ SMS_PROVIDER: 'smspop', SMSPOP_API_TOKEN: 'abcdefghijklmnop', SMSPOP_SENDER_ID: 'BETPROSTAR' }), true).name).toBe('smspop');
    expect(new ConfiguredSmsSender(reader({ SMS_PROVIDER: 'smspop', SMSPOP_API_TOKEN: 'abcdefghijklmnop' }), true).ready).toBe(false);
  });
});

describe('Beem Africa', () => {
  it('Multicountry (Zimbabwe numbers): username/password form, number without +, status 0 = accepted', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { results: [{ status: '0', msgid: '25593581', statustext: 'OK' }], balance: '10.5' }));
    await new BeemSender({ senderId: 'BETPROSTAR', username: 'betpro', password: 'pw' }, fetchMock).send('+263771234567', 'Your code is 123456');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.blsmsgw.com:8443/send.json');
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ USERNAME: 'betpro', PASSWORD: 'pw', DESTADDR: '263771234567', SOURCEADDR: 'BETPROSTAR', MESSAGE: 'Your code is 123456', CHARCODE: '0' });
  });
  it('Multicountry errors are failures (access denied, bad login)', async () => {
    const denied = vi.fn().mockResolvedValue(json(200, { results: [{ status: '10', msgid: '-1', statustext: 'Access denied' }] }));
    await expect(new BeemSender({ senderId: 'S', username: 'u', password: 'p' }, denied).send('+263771234567', 'x')).rejects.toThrow('Access denied');
    const unauth = vi.fn().mockResolvedValue(json(401, { error: 'Authentication failed' }));
    await expect(new BeemSender({ senderId: 'S', username: 'u', password: 'p' }, unauth).send('+263771234567', 'x')).rejects.toThrow('Authentication failed');
  });
  it('SMS API (local): basic auth with key:secret, JSON body, successful + valid recipient', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { successful: true, request_id: 'r1', code: 100, message: 'Message Submitted Successfully', valid: 1, invalid: 0 }));
    await new BeemSender({ senderId: 'BETPROSTAR', apiKey: 'key', secretKey: 'sec' }, fetchMock).send('+255712345678', 'hi');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://apisms.beem.africa/v1/send');
    expect(init.headers.authorization).toBe(`Basic ${Buffer.from('key:sec').toString('base64')}`);
    expect(JSON.parse(init.body as string)).toEqual({ source_addr: 'BETPROSTAR', schedule_time: '', encoding: 0, message: 'hi', recipients: [{ recipient_id: 1, dest_addr: '255712345678' }] });
    const rejected = vi.fn().mockResolvedValue(json(200, { successful: true, valid: 0, invalid: 1, message: 'Invalid recipients' }));
    await expect(new BeemSender({ senderId: 'S', apiKey: 'k', secretKey: 's' }, rejected).send('+255712345678', 'x')).rejects.toThrow(SmsError);
  });
  it('chosen in the admin panel: Multicountry when username/password are set, otherwise the API key pair', () => {
    const reader = (v: Record<string, string>) => ({ version: 1, get: (n: string) => v[n] });
    const multi = new ConfiguredSmsSender(reader({ SMS_PROVIDER: 'beem', BEEM_SENDER_ID: 'BETPROSTAR', BEEM_USERNAME: 'u', BEEM_PASSWORD: 'p' }), true);
    expect(multi.name).toBe('beem');
    expect(multi.ready).toBe(true);
    const missing = new ConfiguredSmsSender(reader({ SMS_PROVIDER: 'beem', BEEM_USERNAME: 'u', BEEM_PASSWORD: 'p' }), true); // no sender ID
    expect(missing.ready).toBe(false);
  });
});

describe('Twilio', () => {
  it('sends with basic auth and a From number', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(201, { sid: 'SM1' }));
    await new TwilioSender({ accountSid: 'AC1', authToken: 't', from: '+15550000000' }, fetchMock).send('+254712345678', 'hi');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
    expect(init.headers.authorization).toBe(`Basic ${Buffer.from('AC1:t').toString('base64')}`);
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ To: '+254712345678', Body: 'hi', From: '+15550000000' });
  });
  it('uses MessagingServiceSid for MG… senders and reports errors', async () => {
    const ok = vi.fn().mockResolvedValue(json(201, {}));
    await new TwilioSender({ accountSid: 'AC1', authToken: 't', from: 'MG123' }, ok).send('+1', 'x');
    expect((ok.mock.calls[0]![1].body as URLSearchParams).get('MessagingServiceSid')).toBe('MG123');
    const bad = vi.fn().mockResolvedValue(json(400, { message: 'Invalid To' }));
    await expect(new TwilioSender({ accountSid: 'AC1', authToken: 't', from: '+1' }, bad).send('+1', 'x')).rejects.toThrow(/Invalid To/);
  });
});

describe('production safety checks', () => {
  const base = { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@h:5432/d' };
  it('refuses the development SMS log or the dev secret (the SMS provider itself is set in the admin panel)', () => {
    expect(() => loadConfig({ ...base, SMS_PROVIDER: 'log' })).toThrow(/SMS_PROVIDER/);
    expect(() => loadConfig({ ...base })).toThrow(/AUTH_SECRET/);
    expect(() => loadConfig({ ...base, AUTH_SECRET: 'x'.repeat(40) })).not.toThrow();
    // docker compose passes unset values as empty strings
    expect(() => loadConfig({ ...base, AUTH_SECRET: 'x'.repeat(40), SMS_PROVIDER: '', VAPID_PUBLIC_KEY: '', API_FOOTBALL_KEY: '' })).not.toThrow();
    expect(() => loadConfig({ ...base, SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'AC', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+1' })).toThrow(/AUTH_SECRET/);
  });
  it('requires the chosen provider’s keys', () => {
    expect(() => loadConfig({ ...base, SMS_PROVIDER: 'africastalking', AUTH_SECRET: 'x'.repeat(40) })).toThrow(/AT_API_KEY/);
  });
  it('starts with a real provider and secret', () => {
    const c = loadConfig({ ...base, SMS_PROVIDER: 'africastalking', AT_USERNAME: 'u', AT_API_KEY: 'k', AUTH_SECRET: 'x'.repeat(40), ALLOWED_PHONE_COUNTRIES: 'ke, ug' });
    expect(c.ALLOWED_PHONE_COUNTRIES).toEqual(['KE', 'UG']);
  });
});

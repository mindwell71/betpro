import { describe, expect, it, vi } from 'vitest';
import { AfricasTalkingSender, SmsError, TwilioSender } from '../src/sms/sms';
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

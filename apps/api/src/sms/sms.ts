import { Logger } from '@nestjs/common';
import type { AppConfig } from '../config';

export const SMS_SENDER = Symbol('SMS_SENDER');

export interface SmsSender {
  readonly name: string;
  /** Sends one SMS. Throws if the provider did not accept the message. */
  send(to: string, text: string): Promise<void>;
}

export class SmsError extends Error {}

const TIMEOUT_MS = 10_000;

/** Africa's Talking — https://developers.africastalking.com/docs/sms/sending */
export class AfricasTalkingSender implements SmsSender {
  readonly name = 'africastalking';
  constructor(
    private readonly opts: { username: string; apiKey: string; senderId?: string; sandbox: boolean },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(to: string, text: string): Promise<void> {
    const url = this.opts.sandbox
      ? 'https://api.sandbox.africastalking.com/version1/messaging'
      : 'https://api.africastalking.com/version1/messaging';
    const body = new URLSearchParams({ username: this.opts.username, to, message: text });
    if (this.opts.senderId) body.set('from', this.opts.senderId);
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { apiKey: this.opts.apiKey, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new SmsError(`Africa's Talking responded ${res.status}`);
    const data = (await res.json()) as { SMSMessageData?: { Recipients?: { status?: string; statusCode?: number }[] } };
    const r = data.SMSMessageData?.Recipients?.[0];
    // 100 Processed, 101 Sent, 102 Queued — anything else means it was not accepted.
    if (!r || ![100, 101, 102].includes(Number(r.statusCode))) {
      throw new SmsError(`Africa's Talking rejected the message: ${r?.status ?? 'no recipient result'}`);
    }
  }
}

/** Twilio — https://www.twilio.com/docs/messaging/api/message-resource#create-a-message-resource */
export class TwilioSender implements SmsSender {
  readonly name = 'twilio';
  constructor(
    private readonly opts: { accountSid: string; authToken: string; from: string },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(to: string, text: string): Promise<void> {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.opts.accountSid)}/Messages.json`;
    const body = new URLSearchParams({ To: to, Body: text });
    if (this.opts.from.startsWith('MG')) body.set('MessagingServiceSid', this.opts.from);
    else body.set('From', this.opts.from);
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${this.opts.accountSid}:${this.opts.authToken}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status !== 201 && res.status !== 200) {
      const err = (await res.json().catch(() => null)) as { message?: string } | null;
      throw new SmsError(`Twilio rejected the message (${res.status}): ${err?.message ?? 'unknown error'}`);
    }
  }
}

/** Development only: writes the message to the server log instead of sending it. */
export class LogSender implements SmsSender {
  readonly name = 'log';
  private readonly logger = new Logger('SMS');
  async send(to: string, text: string): Promise<void> {
    this.logger.warn(`[NOT SENT — development SMS] to ${to}: ${text}`);
  }
}

/** Tests only: keeps messages in memory so tests can read the code. */
export class MemorySender implements SmsSender {
  readonly name = 'memory';
  readonly outbox: { to: string; text: string }[] = [];
  fail = false;
  async send(to: string, text: string): Promise<void> {
    if (this.fail) throw new SmsError('Simulated provider failure');
    this.outbox.push({ to, text });
  }
}

/** Reads a key: the admin panel value if set, else the environment (see SecretsService). */
export type KeyReader = { get(name: string): string | undefined; version: number };

/**
 * The SMS sender in use, built from the keys entered in the admin panel (or the environment).
 * Rebuilt automatically when the keys change. In development, with no provider set, codes are
 * written to the server log instead.
 */
export class ConfiguredSmsSender implements SmsSender {
  private cached: { version: number; sender: SmsSender | null } | null = null;

  constructor(
    private readonly keys: KeyReader,
    private readonly production: boolean,
  ) {}

  current(): SmsSender | null {
    if (this.cached?.version === this.keys.version) return this.cached.sender;
    const k = (n: string) => this.keys.get(n);
    let sender: SmsSender | null = null;
    switch (k('SMS_PROVIDER')) {
      case 'africastalking':
        if (k('AT_USERNAME') && k('AT_API_KEY')) sender = new AfricasTalkingSender({ username: k('AT_USERNAME')!, apiKey: k('AT_API_KEY')!, senderId: k('AT_SENDER_ID'), sandbox: k('AT_SANDBOX') === 'true' });
        break;
      case 'twilio':
        if (k('TWILIO_ACCOUNT_SID') && k('TWILIO_AUTH_TOKEN') && k('TWILIO_FROM')) sender = new TwilioSender({ accountSid: k('TWILIO_ACCOUNT_SID')!, authToken: k('TWILIO_AUTH_TOKEN')!, from: k('TWILIO_FROM')! });
        break;
      case 'log':
        if (!this.production) sender = new LogSender();
        break;
      default:
        if (!this.production) sender = new LogSender();
    }
    this.cached = { version: this.keys.version, sender };
    return sender;
  }

  get name() {
    return this.current()?.name ?? 'not set up';
  }

  get ready() {
    const s = this.current();
    return s !== null && s.name !== 'log';
  }

  async send(to: string, text: string): Promise<void> {
    const s = this.current();
    if (!s) throw new SmsError('SMS is not set up: add the SMS provider keys in the admin panel (Keys & integrations).');
    await s.send(to, text);
  }
}

export function createSmsSender(config: AppConfig, keys: KeyReader): SmsSender {
  // Tests use the in-memory sender so they can read the codes.
  if (config.SMS_PROVIDER === 'memory') return new MemorySender();
  return new ConfiguredSmsSender(keys, config.NODE_ENV === 'production');
}

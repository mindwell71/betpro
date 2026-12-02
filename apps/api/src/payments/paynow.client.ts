import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Paynow (Zimbabwe) over plain HTTP, following the official SDKs (github.com/paynow):
 * - requests and replies are URL-encoded key=value pairs;
 * - every message carries `hash` = SHA-512 (upper-case hex) of all its other values, in the order
 *   they appear, joined without separators, followed by the integration key (lower-case);
 * - a transaction is started at /interface/initiatetransaction (card / web checkout) or
 *   /interface/remotetransaction (mobile money: the player approves on their phone);
 * - its status comes from the poll URL returned when it was started, and is also posted to our result URL.
 *
 * Values we send never contain spaces or characters that URL-encoding changes, so the hash is the
 * same whichever way Paynow reads them.
 */
export const PAYNOW_WEB_URL = 'https://www.paynow.co.zw/interface/initiatetransaction';
export const PAYNOW_MOBILE_URL = 'https://www.paynow.co.zw/interface/remotetransaction';
/** Paynow statuses that mean the money was received. */
export const PAYNOW_PAID = new Set(['paid', 'awaiting delivery', 'delivered']);
/** Statuses after which the payment will never be paid. */
export const PAYNOW_FAILED = new Set(['cancelled', 'failed', 'disputed', 'refunded']);

export type Pairs = [string, string][];

export function paynowHash(pairs: Pairs, integrationKey: string): string {
  const joined = pairs.filter(([k]) => k.toLowerCase() !== 'hash').map(([, v]) => v).join('');
  return createHash('sha512').update(joined + integrationKey.toLowerCase(), 'utf8').digest('hex').toUpperCase();
}

/** Parses a URL-encoded Paynow message, keeping the order (needed for the hash). */
export function parsePairs(body: string): Pairs {
  return [...new URLSearchParams(body.trim()).entries()];
}

/** True when the message has a hash and it is correct. */
export function verifyPairs(pairs: Pairs, integrationKey: string): boolean {
  const got = pairs.find(([k]) => k.toLowerCase() === 'hash')?.[1];
  if (!got) return false;
  const want = paynowHash(pairs, integrationKey);
  const a = Buffer.from(got.toUpperCase());
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

const get = (pairs: Pairs, key: string) => pairs.find(([k]) => k.toLowerCase() === key)?.[1];

export class PaynowError extends Error {}

export interface PaynowConfig {
  integrationId: string;
  integrationKey: string;
  /** The merchant's email (Paynow requires one for mobile payments; players sign up with a phone number). */
  authEmail: string;
}

export type InitiateResult = {
  pollUrl: string;
  redirectUrl: string | null;
  instructions: string | null;
  paynowReference: string | null;
  authCode: string | null;
  authExpires: string | null;
};

export interface StatusResult {
  reference: string | null;
  paynowReference: string | null;
  amountCents: number | null;
  status: string;
  paid: boolean;
  failed: boolean;
}

export class PaynowClient {
  constructor(
    private readonly cfg: PaynowConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private sign(pairs: Pairs): Pairs {
    return [...pairs, ['hash', paynowHash(pairs, this.cfg.integrationKey)]];
  }

  private async post(url: string, pairs: Pairs | null): Promise<Pairs> {
    const res = await this.fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/plain' },
      body: pairs ? new URLSearchParams(pairs).toString() : '',
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new PaynowError(`Paynow answered HTTP ${res.status}`);
    return parsePairs(await res.text());
  }

  /** Starts a payment. Mobile methods send a prompt to the player's phone; card returns a Paynow page to open. */
  async initiate(p: { reference: string; amountCents: number; resultUrl: string; returnUrl: string; method: 'ecocash' | 'onemoney' | 'innbucks' | 'card'; phone?: string }): Promise<InitiateResult> {
    const amount = (p.amountCents / 100).toFixed(2);
    const base: Pairs = [
      ['resulturl', p.resultUrl],
      ['returnurl', p.returnUrl],
      ['reference', p.reference],
      ['amount', amount],
      ['id', this.cfg.integrationId],
      ['additionalinfo', `BetProStar-deposit-${p.reference}`],
      ['authemail', this.cfg.authEmail],
    ];
    const mobile = p.method !== 'card';
    if (mobile && !p.phone) throw new PaynowError('A phone number is needed for mobile money');
    const pairs: Pairs = mobile ? [...base, ['phone', p.phone!], ['method', p.method], ['status', 'Message']] : [...base, ['status', 'Message']];
    const reply = await this.post(mobile ? PAYNOW_MOBILE_URL : PAYNOW_WEB_URL, this.sign(pairs));
    const status = (get(reply, 'status') ?? '').toLowerCase();
    if (status !== 'ok') throw new PaynowError(get(reply, 'error') || 'Paynow could not start the payment');
    if (!verifyPairs(reply, this.cfg.integrationKey)) throw new PaynowError('Paynow reply could not be verified (check the integration key)');
    const pollUrl = get(reply, 'pollurl');
    if (!pollUrl || !/^https:\/\/([a-z0-9-]+\.)*paynow\.co\.zw\//i.test(pollUrl)) throw new PaynowError('Paynow did not return a valid status link');
    return {
      pollUrl,
      redirectUrl: get(reply, 'browserurl') ?? null,
      instructions: get(reply, 'instructions') ?? null,
      paynowReference: get(reply, 'paynowreference') ?? null,
      authCode: get(reply, 'authorizationcode') ?? null,
      authExpires: get(reply, 'authorizationexpires') ?? null,
    };
  }

  /** Reads a status message (from polling, or posted to our result URL); throws if it isn't signed correctly. */
  readStatus(pairs: Pairs): StatusResult {
    if (!verifyPairs(pairs, this.cfg.integrationKey)) throw new PaynowError('Paynow status could not be verified');
    const status = (get(pairs, 'status') ?? '').trim();
    const amount = get(pairs, 'amount');
    const amountCents = amount !== undefined && /^\d+(\.\d{1,2})?$/.test(amount.trim()) ? Math.round(Number(amount) * 100) : null;
    return {
      reference: get(pairs, 'reference') ?? null,
      paynowReference: get(pairs, 'paynowreference') ?? null,
      amountCents,
      status,
      paid: PAYNOW_PAID.has(status.toLowerCase()),
      failed: PAYNOW_FAILED.has(status.toLowerCase()),
    };
  }

  /** Asks Paynow for the current status (only ever at the poll URL Paynow gave us). */
  async poll(pollUrl: string): Promise<StatusResult> {
    if (!/^https:\/\/([a-z0-9-]+\.)*paynow\.co\.zw\//i.test(pollUrl)) throw new PaynowError('Not a Paynow status link');
    return this.readStatus(await this.post(pollUrl, null));
  }
}

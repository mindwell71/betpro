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

export function paynowHash(pairs: Pairs, integrationKey: string, opts: { keyCase?: KeyCase; encoded?: boolean } = {}): string {
  const joined = pairs
    .filter(([k]) => k.toLowerCase() !== 'hash')
    .map(([, v]) => (opts.encoded ? encodeURIComponent(v) : v))
    .join('');
  return createHash('sha512').update(joined + withCase(integrationKey.trim(), opts.keyCase ?? 'lower'), 'utf8').digest('hex').toUpperCase();
}

/**
 * The official Paynow SDKs differ slightly (key lower-cased or not, amount "10.00" / "10" / "10.0").
 * When Paynow refuses a hash it says what the hash should start with, so we can find the variant it
 * expects and remember it. If no variant matches, the Integration ID and Key don't belong together.
 */
export type KeyCase = 'lower' | 'asis' | 'upper';
export type AmountStyle = 'fixed' | 'plain' | 'float';
export interface SignStyle { keyCase: KeyCase; amount: AmountStyle; encoded: boolean }
// Same as Paynow's official Node SDK: key lower-cased, amount written as a plain number ("10", "1.5").
const DEFAULT_STYLE: SignStyle = { keyCase: 'lower', amount: 'plain', encoded: false };
const withCase = (key: string, c: KeyCase) => (c === 'lower' ? key.toLowerCase() : c === 'upper' ? key.toUpperCase() : key);
export const formatAmount = (cents: number, style: AmountStyle) => {
  const n = cents / 100;
  if (style === 'fixed') return n.toFixed(2);
  if (style === 'plain') return String(n);
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
};
/** Signing style that worked, per integration (kept for the life of the process). */
const learned = new Map<string, SignStyle>();
/** Tests only. */
export const forgetSignStyles = () => learned.clear();
const ALL_STYLES: SignStyle[] = (['lower', 'asis', 'upper'] as KeyCase[]).flatMap((keyCase) =>
  (['fixed', 'plain', 'float'] as AmountStyle[]).flatMap((amount) => [false, true].map((encoded) => ({ keyCase, amount, encoded }))),
);

/** Paynow's "Invalid Hash. Hash should start with: D9A6B9" → "D9A6B9". */
export function expectedHashPrefix(error: string | undefined): string | null {
  const m = /invalid hash.*start with:?\s*([0-9a-f]{4,})/i.exec(error ?? '');
  return m ? m[1]!.toUpperCase() : null;
}

/** Parses a URL-encoded Paynow message, keeping the order (needed for the hash). */
export function parsePairs(body: string): Pairs {
  return [...new URLSearchParams(body.trim()).entries()];
}

/** True when the message has a hash and it is correct. */
export function verifyPairs(pairs: Pairs, integrationKey: string): boolean {
  const got = pairs.find(([k]) => k.toLowerCase() === 'hash')?.[1];
  if (!got) return false;
  const a = Buffer.from(got.toUpperCase());
  // The same secret written in lower/upper case: accept whichever way Paynow signed it.
  return (['lower', 'asis', 'upper'] as KeyCase[]).some((keyCase) => {
    const b = Buffer.from(paynowHash(pairs, integrationKey, { keyCase }));
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

const get = (pairs: Pairs, key: string) => pairs.find(([k]) => k.toLowerCase() === key)?.[1];

export class PaynowError extends Error {
  /** True when the cause is our Paynow settings (wrong key/ID), not the player or the network. */
  constructor(message: string, readonly config = false) {
    super(message);
  }
}

export const KEY_MISMATCH_PREFIX = 'Paynow refused the payment because the Integration Key does not match the Integration ID.';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What staff need to compare with Paynow (never the whole key). */
export function keyMismatchMessage(integrationId: string, integrationKey: string): string {
  const k = integrationKey.trim();
  const shape = GUID.test(k)
    ? ''
    : ' A Paynow Integration Key normally looks like 1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f (36 characters); the saved key does not, so it was probably copied wrongly.';
  return (
    `${KEY_MISMATCH_PREFIX} Saved now: Integration ID ${integrationId.trim()}, key of ${k.length} characters (${k.slice(0, 4)}…${k.slice(-4)}).${shape}` +
    ' In Paynow → Settings → 3rd Party Integrations, open the USD integration with exactly this ID and check its key (Paynow can email you a new one). Paste it in admin → Keys & integrations, save, then press Test connection.'
  ).slice(0, 600);
}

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

  private get styleKey() {
    return `${this.cfg.integrationId}:${this.cfg.integrationKey.trim()}`;
  }

  private sign(pairs: Pairs, style: SignStyle): Pairs {
    return [...pairs, ['hash', paynowHash(pairs, this.cfg.integrationKey, style)]];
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
    const mobile = p.method !== 'card';
    if (mobile && !p.phone) throw new PaynowError('A phone number is needed for mobile money');
    const build = (amountStyle: AmountStyle): Pairs => {
      const base: Pairs = [
        ['resulturl', p.resultUrl],
        ['returnurl', p.returnUrl],
        ['reference', p.reference],
        ['amount', formatAmount(p.amountCents, amountStyle)],
        ['id', this.cfg.integrationId.trim()],
        ['additionalinfo', `BetProStar-deposit-${p.reference}`],
        ['authemail', this.cfg.authEmail.trim()],
      ];
      return mobile ? [...base, ['phone', p.phone!], ['method', p.method], ['status', 'Message']] : [...base, ['status', 'Message']];
    };
    const url = mobile ? PAYNOW_MOBILE_URL : PAYNOW_WEB_URL;
    const style = learned.get(this.styleKey) ?? DEFAULT_STYLE;
    let reply = await this.post(url, this.sign(build(style.amount), style));
    let error = get(reply, 'error');
    const prefix = (get(reply, 'status') ?? '').toLowerCase() !== 'ok' ? expectedHashPrefix(error) : null;
    if (prefix) {
      // Find the signing variant Paynow expects from the start of the hash it told us.
      const match = ALL_STYLES.find((st) => paynowHash(build(st.amount), this.cfg.integrationKey, st).startsWith(prefix));
      if (!match) throw new PaynowError(keyMismatchMessage(this.cfg.integrationId, this.cfg.integrationKey), true);
      learned.set(this.styleKey, match);
      reply = await this.post(url, this.sign(build(match.amount), match));
      error = get(reply, 'error');
      if (expectedHashPrefix(error)) throw new PaynowError(keyMismatchMessage(this.cfg.integrationId, this.cfg.integrationKey), true);
    }
    const status = (get(reply, 'status') ?? '').toLowerCase();
    if (status !== 'ok') {
      const config = /integration|invalid id|merchant/i.test(error ?? '');
      throw new PaynowError(error || 'Paynow could not start the payment', config);
    }
    if (!verifyPairs(reply, this.cfg.integrationKey)) throw new PaynowError('Paynow reply could not be verified (check the integration key)', true);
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

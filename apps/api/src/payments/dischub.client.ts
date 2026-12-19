import type { PaymentMethod } from '@betpro/shared';

/** Dischub (dischub.co.zw) payment API: create a payment order, then ask for its status. */
export const DISCHUB_BASE = 'https://dischub.co.zw';

/** Our methods as Dischub names them ("card" is ZimSwitch: Visa / Mastercard / Zimswitch cards). */
export const DISCHUB_METHODS: Partial<Record<PaymentMethod, string>> = { ecocash: 'ecocash', innbucks: 'innbucks', card: 'zimswitch' };

export class DischubError extends Error {
  /** True when the problem is our settings (wrong key or merchant email): staff must fix it, players can't. */
  constructor(
    message: string,
    readonly config = false,
  ) {
    super(message);
  }
}

export interface DischubConfig {
  apiKey: string;
  /** The merchant account's email: Dischub's "recipient". */
  recipient: string;
  /** The name players see on the EcoCash prompt. */
  recipientName: string;
  /** Tests only: another address for Dischub. */
  baseUrl?: string;
}

export interface CreateResult {
  /** Dischub's status text for the method (e.g. "PENDING SUBSCRIBER VALIDATION"). */
  providerStatus: string | null;
  /** InnBucks: the code to enter in the InnBucks app, and the QR code (base64 PNG). */
  code: string | null;
  qrCode: string | null;
  /** Card (ZimSwitch): the Dischub page where the player pays. */
  redirectUrl: string | null;
}

export interface StatusResult {
  orderId: string | null;
  status: 'success' | 'pending' | 'failed' | 'unknown';
  reason: string | null;
  amountCents: number | null;
  currency: string | null;
  recipient: string | null;
}

const text = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : null);

/** Dischub's error text from a JSON body, whatever field it uses. */
function errorText(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  for (const k of ['message', 'error', 'detail', 'status_reason', 'errors']) {
    const v = b[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 300);
    if (v && typeof v === 'object') return JSON.stringify(v).slice(0, 300);
  }
  return null;
}

export class DischubClient {
  constructor(
    private readonly cfg: DischubConfig,
    private readonly fetchFn: typeof fetch,
  ) {}

  private get base() {
    return (this.cfg.baseUrl ?? DISCHUB_BASE).replace(/\/$/, '');
  }

  private async call(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Api-Key': this.cfg.apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new DischubError('The payment service could not be reached. Please try again.');
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (res.status === 401 || res.status === 403) throw new DischubError(`Dischub refused the API key (${res.status})${errorText(json) ? `: ${errorText(json)}` : ''}`, true);
    if (!res.ok || !json || typeof json !== 'object') throw new DischubError(errorText(json) ?? `The payment service answered with an error (${res.status}). Please try again.`);
    return json as Record<string, unknown>;
  }

  /** Starts a payment. `phone` is the 07… number; for EcoCash the prompt goes to it. */
  async create(input: { orderId: string; amountCents: number; method: PaymentMethod; phone: string; currency?: 'USD' | 'ZWG' }): Promise<CreateResult> {
    const method = DISCHUB_METHODS[input.method];
    if (!method) throw new DischubError('This payment method is not available');
    const body: Record<string, unknown> = {
      order_id: input.orderId,
      sender: input.phone,
      recipient: this.cfg.recipient,
      amount: input.amountCents / 100,
      currency: input.currency ?? 'USD',
      payment_method: method,
    };
    if (method === 'ecocash') {
      body.recipient_name = this.cfg.recipientName.slice(0, 100);
      body.payment_details = { ecocash_number: input.phone };
    }
    const r = await this.call('/api/orders/create/', body);
    if (String(r.status ?? '').toLowerCase() !== 'success') throw new DischubError(errorText(r) ?? 'The payment could not be started. Please try again.');
    return {
      providerStatus: text(r.ecocash_status ?? r.innbucks_status ?? r.zimswitch_status ?? r.payment_code_status, 40),
      code: method === 'innbucks' ? text(r.code, 40) : null,
      qrCode: method === 'innbucks' && typeof r.qrcode === 'string' && r.qrcode.length < 200_000 ? r.qrcode.replace(/^data:image\/png;base64,/, '') : null,
      redirectUrl: method === 'zimswitch' ? `${this.base}/api/zimswitch/non/redirect/payment/to/${encodeURIComponent(input.orderId)}` : null,
    };
  }

  /** Asks Dischub for the payment's status. */
  async status(orderId: string): Promise<StatusResult> {
    // Dischub needs the merchant email with the order id (without it: "missing or invalid required keys").
    const r = await this.call('/api/payment/status/3/step/', { order_id: orderId, recipient: this.cfg.recipient });
    const s = String(r.status ?? '').toLowerCase();
    const amount = Number(r.amount);
    return {
      orderId: text(r.order_id, 60),
      status: s === 'success' || s === 'pending' || s === 'failed' ? s : 'unknown',
      reason: text(r.status_reason, 200),
      amountCents: Number.isFinite(amount) && r.amount !== null && r.amount !== '' ? Math.round(amount * 100) : null,
      currency: text(r.currency, 10),
      recipient: text(r.recipient, 200),
    };
  }
}

import webpush from 'web-push';
import type { AppConfig } from '../config';

export interface PushTarget { endpoint: string; p256dh: string; auth: string }
export interface PushPayload { title: string; body: string; url?: string | null; tag?: string }
/** ok = delivered; gone = subscription no longer exists (delete it); failed = try again next time. */
export type PushResult = 'ok' | 'gone' | 'failed';

export interface PushSender {
  readonly enabled: boolean;
  readonly publicKey: string | null;
  send(target: PushTarget, payload: PushPayload): Promise<PushResult>;
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');

/**
 * Push endpoints a browser may give us. Only real push services are accepted, so a player
 * can't make our server send requests to arbitrary or internal addresses.
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^(updates\.)?push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

/** Web Push using the keys entered in the admin panel (or the environment). */
class WebPushSender implements PushSender {
  constructor(private readonly keys: { get(name: string): string | undefined }) {}

  private details() {
    const subject = this.keys.get('VAPID_SUBJECT');
    const publicKey = this.keys.get('VAPID_PUBLIC_KEY');
    const privateKey = this.keys.get('VAPID_PRIVATE_KEY');
    return subject && publicKey && privateKey ? { subject, publicKey, privateKey } : null;
  }

  get enabled() {
    return this.details() !== null;
  }

  get publicKey() {
    return this.details()?.publicKey ?? null;
  }

  async send(target: PushTarget, payload: PushPayload): Promise<PushResult> {
    const details = this.details();
    if (!details || !isAllowedPushEndpoint(target.endpoint)) return 'gone';
    try {
      await webpush.sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, JSON.stringify(payload), {
        vapidDetails: details,
        TTL: 24 * 3600,
        urgency: 'normal',
        timeout: 10_000,
      });
      return 'ok';
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      return status === 404 || status === 410 ? 'gone' : 'failed';
    }
  }
}

/** Tests only: records what would have been sent. Endpoints containing "gone" act as expired. */
export class MemoryPushSender implements PushSender {
  readonly enabled = true;
  readonly publicKey = 'BMemoryPushPublicKeyForTestsOnly000000000000000000000000000000000000000000000000000000';
  readonly sent: { endpoint: string; payload: PushPayload }[] = [];
  async send(target: PushTarget, payload: PushPayload): Promise<PushResult> {
    if (target.endpoint.includes('gone')) return 'gone';
    this.sent.push({ endpoint: target.endpoint, payload });
    return 'ok';
  }
}

export const createPushSender = (config: AppConfig, keys: { get(name: string): string | undefined }): PushSender =>
  config.PUSH_PROVIDER === 'memory' ? new MemoryPushSender() : new WebPushSender(keys);

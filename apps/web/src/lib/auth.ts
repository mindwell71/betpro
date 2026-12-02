import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { getCountries, getCountryCallingCode } from 'libphonenumber-js/max';

/**
 * Server-side player session helpers. The session token lives in an httpOnly cookie that
 * scripts in the page cannot read; only this Next.js server sends it to the API.
 */
export const SESSION_COOKIE = 'bp_session';
/** Short-lived cookie remembering which number is waiting for a code (avoids putting it in the URL). */
export const PENDING_COOKIE = 'bp_pending';

export const API_URL = (process.env.API_INTERNAL_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const secure = process.env.WEB_COOKIE_SECURE !== 'false';

export interface Player {
  id: number;
  phone: string;
  countryCode: string;
  status: string;
  createdAt: string;
  fullName: string | null;
  isAgent: boolean;
  /** Staff opened this session from the admin panel ("Log in as player"): look-only. */
  staffView?: boolean;
}

export interface ApiFailure {
  ok: false;
  status: number;
  message: string;
  reason?: string;
  body: Record<string, unknown>;
}
export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

export async function forwarded(): Promise<Record<string, string>> {
  const h = await headers();
  const out: Record<string, string> = { accept: 'application/json' };
  const xff = h.get('x-forwarded-for');
  if (xff) out['x-forwarded-for'] = xff;
  const ua = h.get('user-agent');
  if (ua) out['user-agent'] = ua.slice(0, 300);
  return out;
}

export async function apiCall<T>(path: string, init: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; token?: string } = {}): Promise<ApiResult<T>> {
  const hdrs = await forwarded();
  if (init.body !== undefined) hdrs['content-type'] = 'application/json';
  if (init.token) hdrs.authorization = `Bearer ${init.token}`;
  try {
    const res = await fetch(`${API_URL}/api/v1${path}`, {
      method: init.method ?? 'GET',
      headers: hdrs,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 204) return { ok: true, data: undefined as T };
    const body = ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    if (!res.ok) {
      const issues = body.issues as { message: string }[] | undefined;
      const message = issues?.[0]?.message ?? (typeof body.message === 'string' ? body.message : 'Something went wrong. Please try again.');
      return { ok: false, status: res.status, message, reason: typeof body.reason === 'string' ? body.reason : undefined, body };
    }
    return { ok: true, data: body as T };
  } catch {
    return { ok: false, status: 0, message: 'The server is not reachable right now. Please try again.', body: {} };
  }
}

/** The signed-in player for this request, or null. Cached per request. */
export const getPlayer = cache(async (): Promise<Player | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const r = await apiCall<Player>('/me', { token });
  return r.ok ? r.data : null;
});

export async function getToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export async function setSession(token: string, expiresAt: string) {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure, sameSite: 'lax', path: '/', expires: new Date(expiresAt) });
}

export async function clearSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

export interface Pending {
  phone: string;
  maskedPhone: string;
  purpose: 'verify_phone' | 'reset_password';
  resendAt: number;
}

export async function setPending(p: Pending) {
  (await cookies()).set(PENDING_COOKIE, JSON.stringify(p), { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 20 * 60 });
}

export async function getPending(purpose: Pending['purpose']): Promise<Pending | null> {
  const raw = (await cookies()).get(PENDING_COOKIE)?.value;
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Pending;
    if (p.purpose !== purpose || typeof p.phone !== 'string' || !/^\+\d{6,16}$/.test(p.phone)) return null;
    return p;
  } catch {
    return null;
  }
}

export async function clearPending() {
  (await cookies()).delete(PENDING_COOKIE);
}

/* ---------- country list for the phone field ---------- */

export interface CountryOption {
  code: string;
  name: string;
  dial: string;
  flag: string;
}

const flag = (code: string) => String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

export const getPhoneCountries = cache(async (): Promise<{ countries: CountryOption[]; defaultCountry: string }> => {
  const cfg = await apiCall<{ allowedCountries: string[]; defaultCountry: string | null }>('/auth/config');
  const allowed = cfg.ok && cfg.data.allowedCountries.length ? cfg.data.allowedCountries : (getCountries() as string[]);
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const countries = allowed
    .filter((c) => (getCountries() as string[]).includes(c))
    .map((code) => ({ code, name: names.of(code) ?? code, dial: `+${getCountryCallingCode(code as never)}`, flag: flag(code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  // The operator's default country (Zimbabwe) is pre-selected and listed first; the rest follow A–Z.
  // Only if no default is configured do we guess from the browser language (e.g. "en-ZW" → ZW).
  const codes = new Set(countries.map((c) => c.code));
  const configured = cfg.ok && cfg.data.defaultCountry && codes.has(cfg.data.defaultCountry) ? cfg.data.defaultCountry : undefined;
  const fromBrowser = ((await headers()).get('accept-language') ?? '')
    .split(',')
    .map((part) => /^[a-z]{2,3}-([A-Za-z]{2})\b/.exec(part.trim())?.[1]?.toUpperCase())
    .find((code): code is string => Boolean(code && codes.has(code)));
  const defaultCountry = configured ?? fromBrowser ?? (codes.has('ZW') ? 'ZW' : countries[0]?.code) ?? 'ZW';
  const first = countries.find((c) => c.code === defaultCountry);
  if (first) countries.splice(countries.indexOf(first), 1), countries.unshift(first);
  return { countries, defaultCountry };
});

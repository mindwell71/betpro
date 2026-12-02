import 'server-only';
import { cookies } from 'next/headers';

export const SESSION_COOKIE = 'bp_admin';

export async function getToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

export async function setSession(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.ADMIN_COOKIE_SECURE !== 'false',
    sameSite: 'strict',
    // Only sent to the back office (it lives under /admin on the main domain).
    path: '/admin',
    expires: expiresAt,
  });
}

export async function clearSession() {
  (await cookies()).delete({ name: SESSION_COOKIE, path: '/admin' });
}

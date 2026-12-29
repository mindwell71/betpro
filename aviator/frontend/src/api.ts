/** Session and API access. The host opens the game at /#code=<one-time code>. */

const TOKEN_KEY = 'aviator:token';

// Some browsers refuse storage inside a frame: the token then lasts until a reload.
let token: string | null = null;
try { token = window.sessionStorage.getItem(TOKEN_KEY); } catch { /* memory only */ }

function setToken(value: string | null) {
  token = value;
  try {
    if (value) window.sessionStorage.setItem(TOKEN_KEY, value);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* memory only */ }
}

export const loggedIn = () => token !== null;

async function openSession() {
  const code = new URLSearchParams(window.location.hash.slice(1)).get('code');
  if (!code) return;
  window.history.replaceState(null, '', window.location.pathname);
  setToken(null);       // a new launch replaces whoever played in this tab before
  try {
    const res = await fetch('/api/session/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
    });
    if (res.ok) setToken(((await res.json()) as { token: string }).token);
  } catch { /* stays a spectator */ }
}

/** Settles once the launch code (if any) has been exchanged. */
export const sessionReady = openSession();

export type HostEvent = 'balance-changed' | 'session-required';
let hostOrigins: string[] = [];
export function setHostOrigins(origins: string[]) { hostOrigins = origins; }

/** Tell the page that embeds the game. Only its configured origins receive it. */
export function notifyHost(event: HostEvent) {
  if (window.parent === window) return;
  for (const origin of hostOrigins) window.parent.postMessage({ type: `aviator:${event}` }, origin);
}

export async function api<T>(path: string, body?: unknown): Promise<{ data?: T; error?: string }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    const res = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST', headers, cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401 && token) {
      setToken(null);
      notifyHost('session-required');
      // Public reads still work for a spectator.
      if (body === undefined) return api<T>(path);
    }
    const data = (await res.json().catch(() => null)) as (T & { detail?: string }) | null;
    if (!res.ok || !data) return { error: data?.detail ?? `Something went wrong (error ${res.status}).` };
    return { data };
  } catch {
    return { error: 'Can’t reach the game. Check your connection.' };
  }
}

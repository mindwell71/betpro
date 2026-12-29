'use server';

import { apiCall, getToken } from '@/lib/auth';

export interface AviatorGame { id: string; name: string; image: string | null; demo: boolean }

/** Aviator Studio's Aviator from the casino catalogue, or null while it is not available. */
export async function aviatorGameAction(): Promise<AviatorGame | null> {
  return featuredGameAction('aviator');
}

/** The game behind a site button (Aviator, Navigator), or null while it is not available. */
export async function featuredGameAction(key: 'aviator' | 'navigator'): Promise<AviatorGame | null> {
  const r = await apiCall<{ game: AviatorGame | null }>(`/casino/featured/${key === 'navigator' ? 'navigator' : 'aviator'}`);
  return r.ok ? r.data.game : null;
}

export type LaunchResult = { ok: true; url: string } | { ok: false; message: string; needsLogin?: boolean };

/** Opens a casino game: demo for anyone, real money for the signed-in player (bets use their balance). */
export async function launchGameAction(gameId: string, mode: 'real' | 'demo', device: 'desktop' | 'mobile'): Promise<LaunchResult> {
  const id = String(gameId).slice(0, 128);
  if (mode === 'demo') {
    const r = await apiCall<{ url: string }>(`/casino/games/${encodeURIComponent(id)}/demo`, { method: 'POST', body: { device } });
    return r.ok ? { ok: true, url: r.data.url } : { ok: false, message: r.message };
  }
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to play for real money.', needsLogin: true };
  const r = await apiCall<{ url: string }>(`/casino/games/${encodeURIComponent(id)}/play`, { method: 'POST', token, body: { device } });
  if (!r.ok && r.status === 401) return { ok: false, message: 'Log in to play for real money.', needsLogin: true };
  return r.ok ? { ok: true, url: r.data.url } : { ok: false, message: r.message };
}

/** Our own Aviator (aviator/ service): a one-time game address for the logged-in player. */
export async function launchOwnAviatorAction(): Promise<LaunchResult> {
  const token = await getToken();
  if (!token) return { ok: false, message: 'Log in to play for real money.', needsLogin: true };
  const r = await apiCall<{ url: string }>('/aviator/launch', { method: 'POST', token, body: {} });
  if (!r.ok && r.status === 401) return { ok: false, message: 'Log in to play for real money.', needsLogin: true };
  return r.ok ? { ok: true, url: r.data.url } : { ok: false, message: r.message };
}

/** Crash & flying games for the side menu's Games row (empty while the casino is not available). */
export async function menuGamesAction(): Promise<AviatorGame[]> {
  const r = await apiCall<{ games: AviatorGame[] }>('/casino/collections/crash?device=mobile');
  return r.ok ? r.data.games.slice(0, 12).map((g) => ({ id: g.id, name: g.name, image: g.image, demo: g.demo })) : [];
}

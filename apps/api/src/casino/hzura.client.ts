/** HZURA casino API (api.hzura.com): game catalogue and game launch. Money moves through our seamless wallet endpoint. */
export const HZURA_BASE = 'https://api.hzura.com';
/** HZURA's sandbox (test) API, for trying games before going live. */
export const HZURA_SANDBOX_BASE = 'https://api-int.hzura.com';

export class HzuraError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
  }
}

export interface HzuraProvider {
  id: string;
  name: string;
  image: string | null;
}

export interface HzuraGame {
  id: string;
  name: string;
  providerId: string;
  providerName: string;
  category: string | null;
  image: string | null;
  demo: boolean;
  mobile: boolean;
  rtp: number | null;
  popularity: number | null;
}

export interface GamePage {
  games: HzuraGame[];
  page: number;
  totalPages: number;
  total: number;
}

type FetchFn = typeof fetch;

const str = (v: unknown, max = 300): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : null);

/** HZURA's error text for staff (never shown to players as is). */
const MESSAGES: Record<string, string> = {
  ip_not_allowed: 'HZURA refused the request: check the API key and that this server\'s IP address is on your HZURA allow-list.',
  casino_access_disabled: 'Casino is not switched on for your HZURA account.',
  wallet_not_configured: 'HZURA has not finished setting up your seamless wallet (wallet address and signing secret).',
  player_not_configured: 'HZURA has not set up the country, currency and language for your players yet.',
  unsupported_currency: 'This currency is not enabled on your HZURA account.',
  launch_unavailable: 'The game provider did not answer in time. Please try again.',
  launch_failed: 'The game provider could not start this game. Please try another game.',
};

export function gameImage(images: unknown): string | null {
  if (!Array.isArray(images)) return null;
  const list = images.filter((i): i is { type?: unknown; url?: unknown } => !!i && typeof i === 'object');
  const pick = list.find((i) => /thumb|square|portrait|icon|cover|default/i.test(String(i.type ?? ''))) ?? list[0];
  const url = str(pick?.url, 1000);
  return url && /^https:\/\//.test(url) ? url : null;
}

export class HzuraClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: FetchFn,
    private readonly baseUrl = HZURA_BASE,
  ) {}

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new HzuraError(`Could not reach HZURA: ${err instanceof Error ? err.message : err}`, 0, null);
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
      const code = str(j.error, 60) ?? str(j.code, 60);
      throw new HzuraError((code && MESSAGES[code]) || str(j.message) || `HZURA answered ${res.status}`, res.status, code);
    }
    return json;
  }

  async providers(): Promise<HzuraProvider[]> {
    const j = (await this.call('GET', '/api/v1/casino/providers')) as { data?: unknown };
    const list = Array.isArray(j?.data) ? j.data : [];
    return list
      .map((p) => p as Record<string, unknown>)
      .map((p) => ({ id: str(p.id, 100) ?? '', name: str(p.name, 100) ?? '', image: str(p.image, 1000) }))
      .filter((p) => p.id && p.name);
  }

  async games(q: { provider?: string; category?: string; search?: string; page?: number; limit?: number; currency?: string; device?: 'desktop' | 'mobile' }): Promise<GamePage> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params.set(k, String(v));
    const j = (await this.call('GET', `/api/v1/casino/games?${params}`)) as { data?: unknown; pagination?: Record<string, unknown> };
    const list = Array.isArray(j?.data) ? j.data : [];
    const games = list
      .map((g) => g as Record<string, unknown>)
      .map((g) => {
        const devices = Array.isArray(g.supported_devices) ? g.supported_devices.map(String) : [];
        return {
          id: str(g.id, 128) ?? '',
          name: str(g.name, 150) ?? '',
          providerId: str(g.provider_id, 100) ?? '',
          providerName: str(g.provider_name, 100) ?? '',
          category: str(g.category, 60),
          image: gameImage(g.images),
          demo: g.demo_support === true,
          mobile: devices.length === 0 || devices.some((d) => /mobile/i.test(d)),
          rtp: typeof g.rtp === 'number' ? g.rtp : g.rtp ? Number(g.rtp) || null : null,
          popularity: typeof g.popularity_rank === 'number' ? g.popularity_rank : null,
        };
      })
      .filter((g) => g.id && g.name);
    const pg = j?.pagination ?? {};
    return { games, page: Number(pg.page) || 1, totalPages: Number(pg.total_pages) || 1, total: Number(pg.total) || games.length };
  }

  async launch(gameId: string, body: { player_id: string; currency?: string; device: 'desktop' | 'mobile'; mode: 'real' | 'demo'; display_name?: string; return_url?: string }): Promise<string> {
    const j = (await this.call('POST', `/api/v1/casino/games/${encodeURIComponent(gameId)}/launch`, body)) as { url?: unknown };
    const url = str(j?.url, 4000);
    if (!url || !/^https?:\/\//.test(url)) throw new HzuraError('HZURA did not return a game address', 502, null);
    return url;
  }
}

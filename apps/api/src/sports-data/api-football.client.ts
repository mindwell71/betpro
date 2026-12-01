/**
 * Minimal client for API-Football v3 (https://www.api-football.com/documentation-v3).
 * Auth: the `x-apisports-key` header. Every call counts against the plan's daily quota, which
 * the API reports in the `x-ratelimit-requests-remaining` response header.
 */

export interface AfFixture {
  fixture: { id: number; date: string; status: { short: string; elapsed: number | null } };
  league: { id: number; name: string; country: string | null; season: number };
  teams: { home: { id: number; name: string; logo: string | null }; away: { id: number; name: string; logo: string | null } };
  goals: { home: number | null; away: number | null };
  score: { halftime?: { home: number | null; away: number | null }; fulltime: { home: number | null; away: number | null } };
}

export interface AfOddsItem {
  fixture: { id: number };
  bookmakers: { id: number; name: string; bets: { id: number; name: string; values: { value: string; odd: string }[] }[] }[];
}

/** In-play odds item from /odds/live. */
export interface AfLiveOddsItem {
  fixture: { id: number; status?: { long?: string; elapsed?: number | null } };
  /** Current score, included in the same response (no extra request needed). */
  teams?: { home?: { goals?: number | null }; away?: { goals?: number | null } };
  /** stopped/blocked: betting must be suspended for the whole match. */
  status?: { stopped?: boolean; blocked?: boolean; finished?: boolean };
  update?: string;
  odds: { id: number; name: string; values: { value: string; odd: string; handicap?: string | null; main?: boolean | null; suspended?: boolean }[] }[];
}

interface AfResponse<T> {
  errors: unknown[] | Record<string, string>;
  results: number;
  paging: { current: number; total: number };
  response: T[];
}

export class ApiFootballError extends Error {}

export class ApiFootballClient {
  requests = 0;
  remaining: number | null = null;

  private nextSlot = 0;

  constructor(
    private readonly opts: { key: string; baseUrl: string; maxPerMinute?: number },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Spaces requests evenly so the plan's per-minute limit is never exceeded. */
  private async throttle() {
    const max = this.opts.maxPerMinute;
    if (!max) return;
    const gap = 60_000 / max;
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  /** Account check for the admin panel. API-Football does not count /status against the daily quota. */
  async status(): Promise<{ plan: string | null; active: boolean; endsAt: string | null; requestsToday: number | null; dailyLimit: number | null }> {
    const body = await this.get<unknown>('status', {});
    const r = (Array.isArray(body.response) ? body.response[0] : body.response) as
      | { subscription?: { plan?: string; end?: string; active?: boolean }; requests?: { current?: number; limit_day?: number } }
      | undefined;
    return {
      plan: r?.subscription?.plan ?? null,
      active: Boolean(r?.subscription?.active),
      endsAt: r?.subscription?.end ?? null,
      requestsToday: typeof r?.requests?.current === 'number' ? r.requests.current : null,
      dailyLimit: typeof r?.requests?.limit_day === 'number' ? r.requests.limit_day : null,
    };
  }

  private async get<T>(path: string, params: Record<string, string | number>): Promise<AfResponse<T>> {
    await this.throttle();
    const url = new URL(path, this.opts.baseUrl.endsWith('/') ? this.opts.baseUrl : `${this.opts.baseUrl}/`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    this.requests++;
    const res = await this.fetchImpl(url, { headers: { 'x-apisports-key': this.opts.key, accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    const remaining = Number(res.headers.get('x-ratelimit-requests-remaining'));
    if (Number.isFinite(remaining) && res.headers.has('x-ratelimit-requests-remaining')) this.remaining = remaining;
    if (!res.ok) throw new ApiFootballError(`API-Football responded ${res.status}`);
    const body = (await res.json()) as AfResponse<T>;
    const errors = Array.isArray(body.errors) ? body.errors : Object.values(body.errors ?? {});
    if (errors.length > 0) throw new ApiFootballError(`API-Football error: ${errors.map(String).join('; ')}`);
    return body;
  }

  async fixturesByDate(date: string): Promise<AfFixture[]> {
    return (await this.get<AfFixture>('fixtures', { date, timezone: 'UTC' })).response;
  }

  async liveFixtures(): Promise<AfFixture[]> {
    return (await this.get<AfFixture>('fixtures', { live: 'all', timezone: 'UTC' })).response;
  }

  /** Up to 20 fixtures by id. */
  async fixturesByIds(ids: number[]): Promise<AfFixture[]> {
    if (ids.length === 0) return [];
    return (await this.get<AfFixture>('fixtures', { ids: ids.slice(0, 20).join('-'), timezone: 'UTC' })).response;
  }

  /** In-play odds for every live match, in one request. */
  async liveOdds(): Promise<AfLiveOddsItem[]> {
    return (await this.get<AfLiveOddsItem>('odds/live', {})).response;
  }

  /** Pre-match odds for one date and bookmaker, one page at a time. */
  async oddsByDate(date: string, bookmaker: number, page: number): Promise<{ items: AfOddsItem[]; totalPages: number }> {
    const body = await this.get<AfOddsItem>('odds', { date, bookmaker, page, timezone: 'UTC' });
    return { items: body.response, totalPages: body.paging?.total ?? 1 };
  }
}

/* ---------------- mapping ---------------- */

export type EventStatus = 'scheduled' | 'live' | 'finished' | 'postponed' | 'cancelled';

/** API-Football fixture status codes → our statuses. */
export function mapStatus(short: string): EventStatus {
  switch (short) {
    case 'TBD':
    case 'NS':
      return 'scheduled';
    case '1H':
    case 'HT':
    case '2H':
    case 'ET':
    case 'BT':
    case 'P':
    case 'LIVE':
    case 'SUSP':
    case 'INT':
      return 'live';
    case 'FT':
    case 'AET':
    case 'PEN':
      return 'finished';
    case 'PST':
      return 'postponed';
    case 'CANC':
    case 'ABD':
    case 'AWD':
    case 'WO':
      return 'cancelled';
    default:
      return 'scheduled';
  }
}

export interface ParsedMarket {
  /** '1x2' | 'double_chance' | 'over_under_1_5' … 'over_under_4_5' | 'btts' */
  key: string;
  name: string;
  isMain: boolean;
  selections: { label: string; name: string; odds: number; sortOrder: number }[];
}

const MATCH_WINNER = 1;
const GOALS_OVER_UNDER = 5;
const BOTH_TEAMS_SCORE = 8;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const DOUBLE_CHANCE = 12;
/** Total-goals lines we take from the bookmaker. */
const LINES = [1.5, 2.5, 3.5, 4.5];
const DC_MAP: Record<string, [string, string, number]> = { homedraw: ['1X', 'Home or draw', 0], homeaway: ['12', 'Home or away', 1], drawaway: ['X2', 'Draw or away', 2], '1x': ['1X', 'Home or draw', 0], '12': ['12', 'Home or away', 1], x2: ['X2', 'Draw or away', 2] };
const lineKey = (l: number) => `over_under_${Math.floor(l)}_5`;

/** Picks the markets we offer from a bookmaker's bets. Odds below 1.01 are ignored. */
export function parseMarkets(bets: AfOddsItem['bookmakers'][number]['bets']): ParsedMarket[] {
  const out: ParsedMarket[] = [];
  const odd = (v: string) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 1.01 && n <= 1000 ? Math.round(n * 1000) / 1000 : null;
  };
  for (const bet of bets) {
    if (bet.id === MATCH_WINNER) {
      const map: Record<string, [string, string, number]> = { Home: ['1', 'Home', 0], Draw: ['X', 'Draw', 1], Away: ['2', 'Away', 2] };
      const sel = bet.values.flatMap((v) => {
        const m = map[v.value];
        const o = odd(v.odd);
        return m && o ? [{ label: m[0], name: m[1], odds: o, sortOrder: m[2] }] : [];
      });
      if (sel.length === 3) out.push({ key: '1x2', name: 'Match result', isMain: true, selections: sel });
    } else if (bet.id === GOALS_OVER_UNDER) {
      for (const line of LINES) {
        const sel = bet.values.flatMap((v) => {
          const o = odd(v.odd);
          if (!o) return [];
          if (v.value === `Over ${line}`) return [{ label: 'Over', name: `Over ${line}`, odds: o, sortOrder: 0 }];
          if (v.value === `Under ${line}`) return [{ label: 'Under', name: `Under ${line}`, odds: o, sortOrder: 1 }];
          return [];
        });
        if (sel.length === 2) out.push({ key: lineKey(line), name: `Total goals ${line}`, isMain: false, selections: sel });
      }
    } else if (bet.id === DOUBLE_CHANCE) {
      const sel = bet.values.flatMap((v) => {
        const m = DC_MAP[norm(v.value)];
        const o = odd(v.odd);
        return m && o ? [{ label: m[0], name: m[1], odds: o, sortOrder: m[2] }] : [];
      });
      if (sel.length === 3) out.push({ key: 'double_chance', name: 'Double chance', isMain: false, selections: sel });
    } else if (bet.id === BOTH_TEAMS_SCORE) {
      const sel = bet.values.flatMap((v) => {
        const o = odd(v.odd);
        return o && (v.value === 'Yes' || v.value === 'No') ? [{ label: v.value, name: v.value, odds: o, sortOrder: v.value === 'Yes' ? 0 : 1 }] : [];
      });
      if (sel.length === 2) out.push({ key: 'btts', name: 'Both teams to score', isMain: false, selections: sel });
    }
  }
  return out;
}

/* ---------------- live markets ---------------- */

const LIVE_1X2 = new Set(['fulltimeresult', 'matchwinner', '1x2', 'matchresult']);
const LIVE_OU = new Set(['overunderline', 'goalsoverunder', 'overunder', 'totalgoals']);
const LIVE_BTTS = new Set(['bothteamstoscore', 'bothteamsscore']);
const LIVE_DC = new Set(['doublechance']);

export interface ParsedLiveMarket extends ParsedMarket {
  /** Labels the bookmaker currently has suspended (shown as closed). */
  suspended: string[];
}

/**
 * Picks our markets from in-play odds. Markets are matched by name (in-play bet ids differ from
 * pre-match ones); over/under is taken for the 1.5–4.5 lines.
 */
export function parseLiveMarkets(odds: AfLiveOddsItem['odds']): ParsedLiveMarket[] {
  const out: ParsedLiveMarket[] = [];
  const num = (v: string) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 1.01 && n <= 1000 ? Math.round(n * 1000) / 1000 : null;
  };
  for (const bet of odds) {
    const name = norm(bet.name);
    if (LIVE_1X2.has(name)) {
      const map: Record<string, [string, string, number]> = { home: ['1', 'Home', 0], '1': ['1', 'Home', 0], draw: ['X', 'Draw', 1], x: ['X', 'Draw', 1], away: ['2', 'Away', 2], '2': ['2', 'Away', 2] };
      const suspended: string[] = [];
      const sel = bet.values.flatMap((v) => {
        const m = map[norm(v.value)];
        const o = num(v.odd);
        if (!m || !o) return [];
        if (v.suspended) suspended.push(m[0]);
        return [{ label: m[0], name: m[1], odds: o, sortOrder: m[2] }];
      });
      if (sel.length === 3) out.push({ key: '1x2', name: 'Match result', isMain: true, selections: sel, suspended });
    } else if (LIVE_OU.has(name)) {
      for (const want of LINES) {
        const suspended: string[] = [];
        const sel = bet.values.flatMap((v) => {
          const o = num(v.odd);
          const line = v.handicap ?? (/\d+(\.\d+)?/.exec(v.value)?.[0] ?? null);
          const side = /^over/i.test(v.value) ? 'Over' : /^under/i.test(v.value) ? 'Under' : null;
          if (!o || !side || line === null || Number(line) !== want) return [];
          if (v.suspended) suspended.push(side);
          return [{ label: side, name: `${side} ${want}`, odds: o, sortOrder: side === 'Over' ? 0 : 1 }];
        });
        if (sel.length === 2) out.push({ key: lineKey(want), name: `Total goals ${want}`, isMain: false, selections: sel, suspended });
      }
    } else if (LIVE_DC.has(name)) {
      const suspended: string[] = [];
      const sel = bet.values.flatMap((v) => {
        const m = DC_MAP[norm(v.value)];
        const o = num(v.odd);
        if (!m || !o) return [];
        if (v.suspended) suspended.push(m[0]);
        return [{ label: m[0], name: m[1], odds: o, sortOrder: m[2] }];
      });
      if (sel.length === 3) out.push({ key: 'double_chance', name: 'Double chance', isMain: false, selections: sel, suspended });
    } else if (LIVE_BTTS.has(name)) {
      const suspended: string[] = [];
      const sel = bet.values.flatMap((v) => {
        const o = num(v.odd);
        const label = /^yes/i.test(v.value) ? 'Yes' : /^no/i.test(v.value) ? 'No' : null;
        if (!o || !label) return [];
        if (v.suspended) suspended.push(label);
        return [{ label, name: label, odds: o, sortOrder: label === 'Yes' ? 0 : 1 }];
      });
      if (sel.length === 2) out.push({ key: 'btts', name: 'Both teams to score', isMain: false, selections: sel, suspended });
    }
  }
  return out;
}

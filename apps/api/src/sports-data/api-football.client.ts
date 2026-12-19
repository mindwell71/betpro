/**
 * Minimal client for API-Football v3 (https://www.api-football.com/documentation-v3).
 * Auth: the `x-apisports-key` header. Every call counts against the plan's daily quota, which
 * the API reports in the `x-ratelimit-requests-remaining` response header.
 */
import { liveStaffMarketKey, MATCH_STAT_ORDER, staffMarketKey, type HeadToHeadItem, type MatchEventItem, type MatchEventType, type MatchStat, type StandingGroup } from '@betpro/shared';

export interface AfFixture {
  fixture: { id: number; date: string; status: { short: string; elapsed: number | null } };
  league: { id: number; name: string; country: string | null; season: number; logo?: string | null; flag?: string | null };
  teams: { home: { id: number; name: string; logo: string | null }; away: { id: number; name: string; logo: string | null } };
  goals: { home: number | null; away: number | null };
  score: { halftime?: { home: number | null; away: number | null }; fulltime: { home: number | null; away: number | null } };
  /** Only in /fixtures?ids= responses: match events and statistics. */
  events?: AfMatchEvent[];
  statistics?: { team: { id: number; name?: string }; statistics: { type: string; value: number | string | null }[] }[];
  /** Only in /fixtures?ids= responses: starting eleven and substitutes of each team. */
  lineups?: { team: { id: number }; startXI?: { player?: { name?: string | null } }[]; substitutes?: { player?: { name?: string | null } }[] }[];
}

export interface AfMatchEvent {
  time: { elapsed: number | null; extra?: number | null };
  team: { id: number; name?: string };
  player?: { id?: number | null; name?: string | null };
  assist?: { id?: number | null; name?: string | null };
  type: string;
  detail?: string | null;
}

export interface AfStandingRow {
  rank: number;
  team: { id: number; name: string; logo?: string | null };
  points: number;
  goalsDiff: number;
  group?: string | null;
  form?: string | null;
  description?: string | null;
  all: { played: number; win: number; draw: number; lose: number; goals: { for: number; against: number } };
}

export interface AfTeamInfo {
  team: { id: number; name: string; country?: string | null; founded?: number | null; logo?: string | null };
  venue?: { name?: string | null; city?: string | null } | null;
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

/** One league (or cup) from /leagues, with its country. */
export interface AfLeague {
  league: { id: number; name: string; type: string | null; logo: string | null };
  country: { name: string | null; code: string | null; flag: string | null };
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
  /** No request before this time (the API said this minute's requests are used up). */
  private pausedUntil = 0;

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
    const at = Math.max(now, this.nextSlot, this.pausedUntil);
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
    // Per-minute limit: when the API says this minute is used up, wait for the next minute.
    const perMinute = Number(res.headers.get('x-ratelimit-remaining'));
    if (res.headers.has('x-ratelimit-remaining') && Number.isFinite(perMinute) && perMinute <= 1) this.pausedUntil = Date.now() + 61_000;
    if (res.status === 429) this.pausedUntil = Date.now() + 61_000;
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

  /**
   * Every league and cup API-Football covers, with its country — one request. Not only those with a
   * season running today: leagues between seasons are included too, so none are missing.
   */
  async leagues(): Promise<AfLeague[]> {
    return (await this.get<AfLeague>('leagues', {})).response;
  }

  /** In-play odds for every live match, in one request. */
  async liveOdds(): Promise<AfLiveOddsItem[]> {
    return (await this.get<AfLiveOddsItem>('odds/live', {})).response;
  }

  /** League table(s) of one league and season (cups can have one table per group). */
  async standings(league: number, season: number): Promise<AfStandingRow[][]> {
    const body = await this.get<{ league?: { standings?: AfStandingRow[][] } }>('standings', { league, season });
    return body.response[0]?.league?.standings ?? [];
  }

  /** Every team of one league and season, with its country, founding year and stadium. */
  async teams(league: number, season: number): Promise<AfTeamInfo[]> {
    return (await this.get<AfTeamInfo>('teams', { league, season })).response;
  }

  /** The last meetings of two teams (any competition). */
  async headToHead(homeTeam: number, awayTeam: number): Promise<AfFixture[]> {
    return (await this.get<AfFixture>('fixtures/headtohead', { h2h: `${homeTeam}-${awayTeam}`, last: 10 })).response;
  }

  /** Pre-match odds of one match, from every bookmaker (used to complete matches that came back with few markets). */
  async oddsByFixture(fixture: number): Promise<AfOddsItem[]> {
    return (await this.get<AfOddsItem>('odds', { fixture })).response;
  }

  /** Pre-match odds for one date from every bookmaker API-Football covers, one page at a time. */
  async oddsByDate(date: string, page: number): Promise<{ items: AfOddsItem[]; totalPages: number }> {
    const body = await this.get<AfOddsItem>('odds', { date, page, timezone: 'UTC' });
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
  /** e.g. '1x2', 'double_chance', 'over_under_2_5', 'correct_score', 'ah_m1_5' (see @betpro/shared markets.ts) */
  key: string;
  name: string;
  isMain: boolean;
  selections: { label: string; name: string; odds: number; sortOrder: number }[];
}

const MATCH_WINNER = 1;
const GOALS_OVER_UNDER = 5;
const BOTH_TEAMS_SCORE = 8;
const DOUBLE_CHANCE = 12;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const DC_MAP: Record<string, [string, string, number]> = { homedraw: ['1X', 'Home or draw', 0], homeaway: ['12', 'Home or away', 1], drawaway: ['X2', 'Draw or away', 2], '1x': ['1X', 'Home or draw', 0], '12': ['12', 'Home or away', 1], x2: ['X2', 'Draw or away', 2] };
const lineKey = (prefix: string, l: number) => `${prefix}_${Math.floor(l)}_5`;
/** Total-goals lines taken from in-play odds. */
const RESULT: Record<string, [string, string, number]> = { home: ['1', 'Home', 0], '1': ['1', 'Home', 0], draw: ['X', 'Draw', 1], x: ['X', 'Draw', 1], away: ['2', 'Away', 2], '2': ['2', 'Away', 2] };
const fmtLine = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

type Value = { value: string; odd: string };
type Out = ParsedMarket[];
const odd = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1.01 && n <= 1000 ? Math.round(n * 1000) / 1000 : null;
};

function threeWay(key: string, name: string, values: Value[], out: Out, isMain = false) {
  const sel = values.flatMap((v) => {
    const m = RESULT[norm(v.value)];
    const o = odd(v.odd);
    return m && o ? [{ label: m[0], name: m[1], odds: o, sortOrder: m[2] }] : [];
  });
  if (sel.length === 3 && new Set(sel.map((s) => s.label)).size === 3) out.push({ key, name, isMain, selections: sel });
}

function doubleChance(key: string, name: string, values: Value[], out: Out) {
  const sel = values.flatMap((v) => {
    const m = DC_MAP[norm(v.value)];
    const o = odd(v.odd);
    return m && o ? [{ label: m[0], name: m[1], odds: o, sortOrder: m[2] }] : [];
  });
  if (sel.length === 3 && new Set(sel.map((s) => s.label)).size === 3) out.push({ key, name, isMain: false, selections: sel });
}

function yesNo(key: string, name: string, values: Value[], out: Out) {
  const sel = values.flatMap((v) => {
    const o = odd(v.odd);
    const l = norm(v.value);
    return o && (l === 'yes' || l === 'no') ? [{ label: l === 'yes' ? 'Yes' : 'No', name: l === 'yes' ? 'Yes' : 'No', odds: o, sortOrder: l === 'yes' ? 0 : 1 }] : [];
  });
  if (sel.length === 2 && sel[0]!.label !== sel[1]!.label) out.push({ key, name, isMain: false, selections: sel });
}

/** "Over 2.5" / "Under 2.5" values → one market per .5 line (both sides needed). */
function overUnderLines(prefix: string, name: (line: number) => string, values: Value[], out: Out, maxLine = 9.5, used?: Set<Value>) {
  const lines = new Map<number, ParsedMarket['selections']>();
  const byLine = new Map<number, Value[]>();
  for (const v of values) {
    const m = /^(over|under)\s*(\d{1,2}(?:\.5))$/i.exec(v.value.trim());
    const o = odd(v.odd);
    if (!m || !o) continue;
    const line = Number(m[2]);
    if (line > maxLine) continue;
    const side = m[1]!.toLowerCase() === 'over' ? 'Over' : 'Under';
    const list = lines.get(line) ?? [];
    if (!list.some((s) => s.label === side)) {
      list.push({ label: side, name: `${side} ${line}`, odds: o, sortOrder: side === 'Over' ? 0 : 1 });
      byLine.set(line, [...(byLine.get(line) ?? []), v]);
    }
    lines.set(line, list);
  }
  for (const [line, sel] of [...lines].sort((a, b) => a[0] - b[0])) {
    if (sel.length !== 2) continue;
    out.push({ key: lineKey(prefix, line), name: name(line), isMain: false, selections: sel });
    for (const v of byLine.get(line) ?? []) used?.add(v);
  }
}

function exactScores(key: string, name: string, values: Value[], out: Out, used?: Set<Value>) {
  const sel = values.flatMap((v, i) => {
    const m = /^(\d{1,2}):(\d{1,2})$/.exec(v.value.trim());
    const o = odd(v.odd);
    if (m && o) used?.add(v);
    return m && o ? [{ label: `${Number(m[1])}:${Number(m[2])}`, name: `${Number(m[1])}-${Number(m[2])}`, odds: o, sortOrder: i }] : [];
  });
  if (sel.length >= 2) out.push({ key, name, isMain: false, selections: sel });
}

function oddEven(key: string, name: string, values: Value[], out: Out) {
  const sel = values.flatMap((v) => {
    const o = odd(v.odd);
    const l = norm(v.value);
    return o && (l === 'odd' || l === 'even') ? [{ label: l === 'odd' ? 'Odd' : 'Even', name: l === 'odd' ? 'Odd' : 'Even', odds: o, sortOrder: l === 'odd' ? 0 : 1 }] : [];
  });
  if (sel.length === 2 && sel[0]!.label !== sel[1]!.label) out.push({ key, name, isMain: false, selections: sel });
}

function htft(values: Value[], out: Out) {
  const sel = values.flatMap((v) => {
    const [a, b] = v.value.split('/').map((x) => RESULT[norm(x)]);
    const o = odd(v.odd);
    return a && b && o ? [{ label: `${a[0]}/${b[0]}`, name: `${a[1]} / ${b[1]}`, odds: o, sortOrder: a[2] * 3 + b[2] }] : [];
  });
  if (sel.length >= 2) out.push({ key: 'htft', name: 'Half-time / full-time', isMain: false, selections: sel });
}

function resultBtts(values: Value[], out: Out) {
  const sel = values.flatMap((v) => {
    const [a, b] = v.value.split('/');
    const r = a ? RESULT[norm(a)] : undefined;
    const yn = b ? norm(b) : '';
    const o = odd(v.odd);
    return r && o && (yn === 'yes' || yn === 'no') ? [{ label: `${r[0]}/${yn === 'yes' ? 'Yes' : 'No'}`, name: `${r[1]} & ${yn === 'yes' ? 'both score' : 'not both score'}`, odds: o, sortOrder: r[2] * 2 + (yn === 'yes' ? 0 : 1) }] : [];
  });
  if (sel.length >= 2) out.push({ key: 'result_btts', name: 'Result & both teams to score', isMain: false, selections: sel });
}

function resultTotal(values: Value[], out: Out) {
  const lines = new Map<number, ParsedMarket['selections']>();
  for (const v of values) {
    const m = /^(home|draw|away)\s*\/\s*(over|under)\s*(\d{1,2}\.5)$/i.exec(v.value.trim());
    const o = odd(v.odd);
    if (!m || !o) continue;
    const r = RESULT[norm(m[1]!)]!;
    const side = m[2]!.toLowerCase() === 'over' ? 'Over' : 'Under';
    const line = Number(m[3]);
    const list = lines.get(line) ?? [];
    list.push({ label: `${r[0]}/${side}`, name: `${r[1]} & ${side.toLowerCase()} ${line}`, odds: o, sortOrder: r[2] * 2 + (side === 'Over' ? 0 : 1) });
    lines.set(line, list);
  }
  for (const [line, sel] of [...lines].sort((a, b) => a[0] - b[0])) if (sel.length >= 2) out.push({ key: lineKey('result_total', line), name: `Result & total goals ${line}`, isMain: false, selections: sel });
}

/** Asian handicap: "Home -1.5" with "Away +1.5". Only whole and half lines, and only when both sides agree. */
function asianHandicap(values: Value[], out: Out, used?: Set<Value>) {
  const lines = new Map<number, { home?: number; away?: number; values?: Value[] }>();
  for (const v of values) {
    const m = /^(home|away)\s*([+-]?\d{1,2}(?:\.\d{1,2})?)$/i.exec(v.value.trim());
    const o = odd(v.odd);
    if (!m || !o) continue;
    const n = Number(m[2]);
    if (Math.round(n * 2) !== n * 2) continue; // quarter lines (±0.25, ±0.75) are not offered
    const home = m[1]!.toLowerCase() === 'home';
    const homeLine = home ? n : -n;
    const entry = lines.get(homeLine) ?? {};
    entry[home ? 'home' : 'away'] = o;
    entry.values = [...(entry.values ?? []), v];
    lines.set(homeLine, entry);
  }
  for (const [hl, e] of [...lines].sort((a, b) => a[0] - b[0])) {
    if (!e.home || !e.away || Math.abs(hl) > 5) continue;
    for (const v of e.values ?? []) used?.add(v);
    const key = hl === 0 ? 'ah_0' : `ah_${hl < 0 ? 'm' : 'p'}${Math.floor(Math.abs(hl))}${Math.abs(hl) % 1 ? '_5' : ''}`;
    out.push({
      key,
      name: `Asian handicap ${fmtLine(hl)}`,
      isMain: false,
      selections: [
        { label: '1', name: `Home ${fmtLine(hl)}`, odds: e.home, sortOrder: 0 },
        { label: '2', name: `Away ${fmtLine(-hl)}`, odds: e.away, sortOrder: 1 },
      ],
    });
  }
}

function twoTeams(key: string, name: string, values: Value[], out: Out) {
  const sel = values.flatMap((v) => {
    const l = norm(v.value);
    const o = odd(v.odd);
    return o && (l === 'home' || l === 'away') ? [{ label: l === 'home' ? '1' : '2', name: l === 'home' ? 'Home' : 'Away', odds: o, sortOrder: l === 'home' ? 0 : 1 }] : [];
  });
  if (sel.length === 2 && sel[0]!.label !== sel[1]!.label) out.push({ key, name, isMain: false, selections: sel });
}

function highestHalf(values: Value[], out: Out) {
  const map: Record<string, [string, string, number]> = { '1sthalf': ['1H', '1st half', 0], '2ndhalf': ['2H', '2nd half', 1], draw: ['X', 'Equal', 2], equal: ['X', 'Equal', 2] };
  const sel = values.flatMap((v) => {
    const m = map[norm(v.value)];
    const o = odd(v.odd);
    return m && o ? [{ label: m[0], name: m[1], odds: o, sortOrder: m[2] }] : [];
  });
  if (sel.length === 3) out.push({ key: 'highest_half', name: 'Highest scoring half', isMain: false, selections: sel });
}

function exactGoals(values: Value[], out: Out, used?: Set<Value>) {
  const sel = values.flatMap((v) => {
    const m = /^(\d{1,2})$/.exec(v.value.trim());
    const o = odd(v.odd);
    if (m && o) used?.add(v);
    return m && o ? [{ label: m[1]!, name: `${m[1]} goal${m[1] === '1' ? '' : 's'}`, odds: o, sortOrder: Number(m[1]) }] : [];
  });
  if (sel.length >= 2) out.push({ key: 'exact_goals', name: 'Exact number of goals', isMain: false, selections: sel });
}

/** Pre-match bets by (normalised) name; ids are used as a fallback for the long-standing ones. */
const BETS: Record<string, (values: Value[], out: Out, used: Set<Value>) => void> = {
  matchwinner: (v, o) => threeWay('1x2', 'Match result', v, o, true),
  homeaway: (v, o) => twoTeams('dnb', 'Draw no bet', v, o),
  doublechance: (v, o) => doubleChance('double_chance', 'Double chance', v, o),
  bothteamsscore: (v, o) => yesNo('btts', 'Both teams to score', v, o),
  goalsoverunder: (v, o, u) => overUnderLines('over_under', (l) => `Total goals ${l}`, v, o, MAX_GOAL_LINE, u),
  goalsoverunderfirsthalf: (v, o, u) => overUnderLines('over_under_1h', (l) => `1st half total goals ${l}`, v, o, MAX_GOAL_LINE, u),
  goalsoverundersecondhalf: (v, o, u) => overUnderLines('over_under_2h', (l) => `2nd half total goals ${l}`, v, o, MAX_GOAL_LINE, u),
  firsthalfwinner: (v, o) => threeWay('1h_1x2', '1st half result', v, o),
  secondhalfwinner: (v, o) => threeWay('2h_1x2', '2nd half result', v, o),
  doublechancefirsthalf: (v, o) => doubleChance('1h_double_chance', '1st half double chance', v, o),
  htftdouble: (v, o) => htft(v, o),
  exactscore: (v, o, u) => exactScores('correct_score', 'Correct score', v, o, u),
  correctscorefirsthalf: (v, o, u) => exactScores('1h_correct_score', '1st half correct score', v, o, u),
  totalhome: (v, o, u) => overUnderLines('home_total', (l) => `Home team total goals ${l}`, v, o, MAX_GOAL_LINE, u),
  totalaway: (v, o, u) => overUnderLines('away_total', (l) => `Away team total goals ${l}`, v, o, MAX_GOAL_LINE, u),
  oddeven: (v, o) => oddEven('odd_even', 'Odd / even goals', v, o),
  oddevenfirsthalf: (v, o) => oddEven('1h_odd_even', '1st half odd / even goals', v, o),
  resultsbothteamsscore: (v, o) => resultBtts(v, o),
  resulttotalgoals: (v, o) => resultTotal(v, o),
  cleansheethome: (v, o) => yesNo('home_clean_sheet', 'Home team clean sheet', v, o),
  cleansheetaway: (v, o) => yesNo('away_clean_sheet', 'Away team clean sheet', v, o),
  wintonilhome: (v, o) => yesNo('home_win_to_nil', 'Home team to win to nil', v, o),
  wintonilaway: (v, o) => yesNo('away_win_to_nil', 'Away team to win to nil', v, o),
  winbothhalves: (v, o) => twoTeams('win_both_halves', 'To win both halves', v, o),
  bothteamsscorefirsthalf: (v, o) => yesNo('1h_btts', '1st half both teams to score', v, o),
  bothteamstoscorefirsthalf: (v, o) => yesNo('1h_btts', '1st half both teams to score', v, o),
  bothteamstoscoresecondhalf: (v, o) => yesNo('2h_btts', '2nd half both teams to score', v, o),
  bothteamsscoresecondhalf: (v, o) => yesNo('2h_btts', '2nd half both teams to score', v, o),
  highestscoringhalf: (v, o) => highestHalf(v, o),
  asianhandicap: (v, o, u) => asianHandicap(v, o, u),
  exactgoalsnumber: (v, o, u) => exactGoals(v, o, u),
};
/** Goal over/under lines offered: 0.5 up to 4.5 (higher lines are not offered). */
export const MAX_GOAL_LINE = 4.5;
/** Over/under goal markets: lines the rule does not take (5.5+, whole and quarter lines) are dropped, not offered. */
const GOAL_LINE_READERS = new Set(['goalsoverunder', 'goalsoverunderfirsthalf', 'goalsoverundersecondhalf', 'totalhome', 'totalaway']);
/** "Goal Line" markets (Asian totals on whole and quarter lines) are not offered. */
const isGoalLineMarket = (name: string) => norm(name).includes('goalline');
const BY_ID: Record<number, string> = { [MATCH_WINNER]: 'matchwinner', [GOALS_OVER_UNDER]: 'goalsoverunder', [BOTH_TEAMS_SCORE]: 'bothteamsscore', [DOUBLE_CHANCE]: 'doublechance' };

/** Text from the feed, made safe to show: no control characters, single spaces, limited length. */
const clean = (v: unknown, max: number) =>
  String(v ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** A short label that stays the same for the same option on every import (so prices update in place). */
function stableLabel(value: string): string {
  if (value.length <= 20) return value;
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193) >>> 0;
  return `#${h.toString(16).padStart(8, '0')}`;
}

/**
 * Any other bet API-Football offers (corners, cards, scorers…): imported as it is, under
 * "af_<bet id>". There is no automatic rule for it: staff enter the result after the match.
 */
function staffMarket(bet: AfOddsItem['bookmakers'][number]['bets'][number], out: Out, nameSuffix = '', minOptions = 2) {
  if (!Number.isInteger(bet.id) || bet.id <= 0 || bet.id > 999_999) return;
  const name = clean(bet.name, 100) + nameSuffix;
  if (!name) return;
  const seen = new Set<string>();
  const sel: ParsedMarket['selections'] = [];
  bet.values.forEach((v, i) => {
    const text = clean(v.value, 120);
    const o = odd(v.odd);
    if (!text || !o) return;
    const label = stableLabel(text);
    if (seen.has(label)) return;
    seen.add(label);
    sel.push({ label, name: text, odds: o, sortOrder: i });
  });
  if (sel.length >= minOptions) out.push({ key: staffMarketKey(bet.id), name, isMain: false, selections: sel });
}

/**
 * Every market in a bookmaker's bets. Markets with an automatic rule are kept only when every outcome
 * it needs is there with a valid price (1.01–1000). All other bets become staff markets (see staffMarket).
 */
/**
 * The feed does not always send text: "Exact Goals Number" options come as numbers (0, 1, 2…), and
 * names or prices may be missing. Every option is turned into text first, so nothing can stop an import.
 */
function asText(v: unknown): string {
  return v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v);
}

export function parseMarkets(rawBets: AfOddsItem['bookmakers'][number]['bets']): ParsedMarket[] {
  const out: ParsedMarket[] = [];
  const seen = new Set<string>();
  const bets = (Array.isArray(rawBets) ? rawBets : []).map((b) => ({
    id: b?.id,
    name: asText(b?.name),
    values: (Array.isArray(b?.values) ? b.values : []).map((v) => ({ value: asText(v?.value), odd: asText(v?.odd) })),
  }));
  for (const bet of bets) {
    if (isGoalLineMarket(bet.name)) continue;
    const readerName = BETS[norm(bet.name ?? '')] ? norm(bet.name ?? '') : (BY_ID[bet.id] ?? '');
    const reader = BETS[readerName];
    const found: ParsedMarket[] = [];
    const used = new Set<Value>();
    if (reader) reader(bet.values, found, used);
    // No automatic rule, or the rule could not read this bet's options: still offered, settled by staff after the match.
    // (Not for the main markets — 1X2, double chance, goals, both teams to score — whose missing prices mean they are not ready.)
    if (GOAL_LINE_READERS.has(readerName)) {
      // Only the 0.5–4.5 lines; nothing else from this bet is offered.
    } else if (found.length === 0 && !(bet.id in BY_ID)) staffMarket(bet, found);
    // Lines the automatic rule does not take (whole and quarter lines, very high lines, other scores) are
    // not thrown away: they are offered too, settled by staff.
    else if (used.size > 0) {
      const rest = bet.values.filter((v) => !used.has(v));
      // Even a single leftover option (e.g. "6 or more goals") can be backed on its own.
      if (rest.length > 0) staffMarket({ ...bet, values: rest }, found, ' (more lines)', 1);
    }
    for (const m of found) {
      if (seen.has(m.key)) continue; // the same market listed twice: keep the first
      seen.add(m.key);
      out.push(m);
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
 * Every market in the in-play odds. Result, double chance, both teams to score and total goals (every
 * .5 line) are matched by name (in-play bet ids differ from pre-match ones) and settled from the score;
 * every other in-play bet is offered as "af_l<bet id>" and settled by staff after the match.
 */
export function parseLiveMarkets(rawOdds: AfLiveOddsItem['odds']): ParsedLiveMarket[] {
  const out: ParsedLiveMarket[] = [];
  const odds = (Array.isArray(rawOdds) ? rawOdds : []).map((b) => ({
    ...b,
    name: asText(b?.name),
    values: (Array.isArray(b?.values) ? b.values : []).map((v) => ({
      ...v,
      value: asText(v?.value),
      odd: asText(v?.odd),
      handicap: v?.handicap === null || v?.handicap === undefined ? v?.handicap : asText(v.handicap),
    })),
  }));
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
      const lines = [...new Set(bet.values.map((v) => Number(v.handicap ?? /\d+(\.\d+)?/.exec(v.value)?.[0] ?? NaN)))]
        .filter((n) => Number.isFinite(n) && n * 2 === Math.round(n * 2) && n % 1 !== 0 && n <= MAX_GOAL_LINE)
        .sort((a, b) => a - b);
      for (const want of lines) {
        const suspended: string[] = [];
        const sel = bet.values.flatMap((v) => {
          const o = num(v.odd);
          const line = v.handicap ?? (/\d+(\.\d+)?/.exec(v.value)?.[0] ?? null);
          const side = /^over/i.test(v.value) ? 'Over' : /^under/i.test(v.value) ? 'Under' : null;
          if (!o || !side || line === null || Number(line) !== want) return [];
          if (v.suspended) suspended.push(side);
          return [{ label: side, name: `${side} ${want}`, odds: o, sortOrder: side === 'Over' ? 0 : 1 }];
        });
        if (sel.length === 2) out.push({ key: lineKey('over_under', want), name: `Total goals ${want}`, isMain: false, selections: sel, suspended });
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
    } else if (!isGoalLineMarket(bet.name)) {
      liveStaffMarket(bet, out);
    }
  }
  const seen = new Set<string>();
  return out.filter((m) => !seen.has(m.key) && Boolean(seen.add(m.key)));
}

/** Any other in-play bet (corners, cards, next goal…): offered live, settled by staff after the match. */
function liveStaffMarket(bet: AfLiveOddsItem['odds'][number], out: ParsedLiveMarket[]) {
  if (!Number.isInteger(bet.id) || bet.id <= 0 || bet.id > 999_999) return;
  const name = clean(bet.name, 120);
  if (!name) return;
  const seen = new Set<string>();
  const sel: ParsedLiveMarket['selections'] = [];
  const suspended: string[] = [];
  bet.values.forEach((v, i) => {
    const handicap = clean(v.handicap ?? '', 20);
    const value = clean(v.value, 100);
    const text = handicap && !value.includes(handicap) ? `${value} ${handicap}` : value;
    const o = odd(v.odd);
    if (!text || !o) return;
    const label = stableLabel(text);
    if (seen.has(label)) return;
    seen.add(label);
    if (v.suspended) suspended.push(label);
    sel.push({ label, name: text, odds: o, sortOrder: i });
  });
  if (sel.length >= 2) out.push({ key: liveStaffMarketKey(bet.id), name, isMain: false, selections: sel, suspended });
}

/* ---------------- match details and tables ---------------- */

const txt = (v: unknown, max = 60) => {
  const t = clean(v, max);
  return t || undefined;
};

/** Goals, cards, substitutions and VAR decisions, in match order, ready to show. */
export function compactEvents(list: AfFixture['events'] & object, homeTeamId: number): MatchEventItem[] {
  const out: MatchEventItem[] = [];
  for (const e of list.slice(0, 200)) {
    const kind = norm(e.type ?? '');
    const detail = norm(e.detail ?? '');
    let type: MatchEventType | null = null;
    if (kind === 'goal') type = detail.includes('own') ? 'own_goal' : detail.includes('missed') ? 'missed_penalty' : detail.includes('penalty') ? 'penalty' : 'goal';
    else if (kind === 'card') type = detail.includes('red') || detail.includes('second') ? 'red' : 'yellow';
    else if (kind === 'subst') type = 'sub';
    else if (kind === 'var') type = 'var';
    const minute = e.time?.elapsed;
    if (!type || typeof minute !== 'number' || minute < 0 || minute > 200) continue;
    out.push({
      minute,
      ...(typeof e.time.extra === 'number' && e.time.extra > 0 ? { extra: e.time.extra } : {}),
      side: e.team?.id === homeTeamId ? 'home' : 'away',
      type,
      ...(txt(e.player?.name) ? { player: txt(e.player?.name) } : {}),
      ...(txt(e.assist?.name) ? { assist: txt(e.assist?.name) } : {}),
      ...(type === 'var' && txt(e.detail) ? { detail: txt(e.detail) } : {}),
    });
  }
  return out.sort((a, b) => a.minute - b.minute || (a.extra ?? 0) - (b.extra ?? 0));
}

/**
 * The players who took part, for goal-scorer bets: each team's starting eleven plus the players
 * named in its substitutions. Null when the feed has no line-ups.
 */
export function matchPlayers(f: AfFixture): { home: string[]; away: string[] } | null {
  if (!Array.isArray(f.lineups) || f.lineups.length < 2) return null;
  const names = (teamId: number) => {
    const l = f.lineups!.find((x) => x.team?.id === teamId);
    const out = new Set<string>();
    for (const p of l?.startXI ?? []) if (txt(p.player?.name)) out.add(txt(p.player?.name)!);
    for (const e of f.events ?? []) if (e.team?.id === teamId && norm(e.type ?? '') === 'subst') for (const n of [e.player?.name, e.assist?.name]) if (txt(n)) out.add(txt(n)!);
    return [...out].slice(0, 40);
  };
  const home = names(f.teams.home.id);
  const away = names(f.teams.away.id);
  return home.length >= 7 && away.length >= 7 ? { home, away } : null;
}

/** The main match statistics, home and away side by side. */
export function compactStats(list: NonNullable<AfFixture['statistics']>, homeTeamId: number): MatchStat[] {
  const home = list.find((t) => t.team?.id === homeTeamId) ?? list[0];
  const away = list.find((t) => t !== home);
  if (!home || !away) return [];
  const val = (side: typeof home, type: string) => {
    const v = side.statistics?.find((s) => s.type === type)?.value;
    // A figure the feed did not send is unknown (shown as –), never 0: bets are not settled on it.
    return v === null || v === undefined ? '–' : clean(v, 10);
  };
  return MATCH_STAT_ORDER.filter((type) => home.statistics?.some((s) => s.type === type) || away.statistics?.some((s) => s.type === type)).map((type) => ({ type, home: val(home, type), away: val(away, type) }));
}

/** League table(s), trimmed to what the site shows. */
/** Finished earlier meetings, newest first (at most 10), in the small form stored for the match page. */
export function compactHeadToHead(list: AfFixture[]): HeadToHeadItem[] {
  const done = new Set(['FT', 'AET', 'PEN']);
  return list
    .filter((f) => done.has(f.fixture?.status?.short) && typeof f.goals?.home === 'number' && typeof f.goals?.away === 'number')
    .sort((a, b) => Date.parse(b.fixture.date) - Date.parse(a.fixture.date))
    .slice(0, 10)
    .map((f) => ({
      date: new Date(f.fixture.date).toISOString(),
      home: clean(f.teams.home.name, 80),
      away: clean(f.teams.away.name, 80),
      homeGoals: f.goals.home!,
      awayGoals: f.goals.away!,
      ...(f.league?.name ? { league: clean(f.league.name, 80) } : {}),
    }));
}

export function compactStandings(groups: AfStandingRow[][]): StandingGroup[] {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return groups.slice(0, 20).map((rows, i) => ({
    name: clean(rows[0]?.group ?? '', 80) || (groups.length > 1 ? `Group ${i + 1}` : 'Table'),
    rows: rows.slice(0, 40).map((r) => ({
      rank: n(r.rank),
      teamId: String(r.team?.id ?? ''),
      team: clean(r.team?.name, 80),
      ...(r.team?.logo ? { logo: clean(r.team.logo, 300) } : {}),
      played: n(r.all?.played),
      won: n(r.all?.win),
      drawn: n(r.all?.draw),
      lost: n(r.all?.lose),
      gf: n(r.all?.goals?.for),
      ga: n(r.all?.goals?.against),
      gd: n(r.goalsDiff),
      points: n(r.points),
      ...(r.form ? { form: clean(r.form, 10).replace(/[^WDL]/g, '') } : {}),
    })),
  }));
}

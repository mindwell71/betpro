/**
 * Automatic results for the markets that the score alone cannot decide (corners, cards, shots,
 * goal scorers, team to score first…), from the final match statistics, events and line-ups.
 *
 * Everything is settled on normal time (90 minutes plus stoppage time), like the other markets.
 * When the data needed is missing, unclear or the market is not recognised, the answer is null:
 * the selection then waits for our team (and is voided if nobody decides in time). A result is
 * never guessed.
 */
import type { SelectionOutcome } from './betting';
import type { MatchEventItem, MatchStat } from './match-info';
import type { Score } from './markets';

export interface MatchPlayers {
  home: string[];
  away: string[];
}

export interface MatchFacts {
  /** Score after 90 minutes. */
  ft: Score;
  /** Half-time score, if known. */
  ht: Score | null;
  /** Full-match statistics (null if the feed has none). */
  stats: MatchStat[] | null;
  /** Goals, cards and substitutions (null if the feed has none). */
  events: MatchEventItem[] | null;
  /** Players who took part (null if line-ups are unknown). */
  players: MatchPlayers | null;
  /** The match went to extra time or penalties: statistics then include extra time. */
  extraTime: boolean;
}

type Side = 'home' | 'away';
type Outcome = SelectionOutcome | null;

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9+./\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/* ---------------- reading the data ---------------- */

/** A whole-match statistic for one side ("Corner Kicks", "Yellow Cards"…), or null when unknown. */
function stat(f: MatchFacts, type: string, side: Side): number | null {
  if (f.extraTime || !f.stats || f.stats.length === 0) return null;
  const row = f.stats.find((s) => s.type === type);
  if (!row) return null;
  // Only plain whole numbers count: a missing figure ("–", empty) is unknown, never zero.
  const v = String(row[side]).trim();
  return /^\d{1,4}$/.test(v) ? Number(v) : null;
}
const both = (f: MatchFacts, type: string) => {
  const h = stat(f, type, 'home');
  const a = stat(f, type, 'away');
  return h === null || a === null ? null : { home: h, away: a, total: h + a };
};

/** Events in normal time (stoppage time at the end of the second half is still minute 90). */
const normalTime = (f: MatchFacts) => (f.events ?? []).filter((e) => e.minute <= 90);

interface Goal {
  minute: number;
  extra: number;
  /** Team the goal counts for. */
  side: Side;
  /** Scorer (none for own goals: they never count for a goal scorer). */
  scorer: string | null;
  ownGoal: boolean;
}

/**
 * The goals of normal time in order, checked against the 90-minute score. The feed lists an own
 * goal under one team or the other depending on the source, so both readings are tried; if neither
 * gives the final score, or they disagree on the order, the goals are unknown (null).
 */
function goals(f: MatchFacts): Goal[] | null {
  if (!f.events) return null;
  const list = normalTime(f).filter((e) => e.type === 'goal' || e.type === 'penalty' || e.type === 'own_goal');
  const read = (ownGoalForOther: boolean): Goal[] =>
    list.map((e) => ({
      minute: e.minute,
      extra: e.extra ?? 0,
      side: e.type === 'own_goal' && ownGoalForOther ? (e.side === 'home' ? 'away' : 'home') : e.side,
      scorer: e.type === 'own_goal' ? null : (e.player ?? null),
      ownGoal: e.type === 'own_goal',
    }));
  const fits = (g: Goal[]) => g.filter((x) => x.side === 'home').length === f.ft.home && g.filter((x) => x.side === 'away').length === f.ft.away;
  const a = read(true);
  const b = read(false);
  const okA = fits(a);
  const okB = fits(b);
  if (okA && okB) return a.every((x, i) => x.side === b[i]!.side) ? a : null;
  return okA ? a : okB ? b : null;
}

/* ---------------- reading the selection ---------------- */

/** "Over 9.5" / "Under 3" / "Exactly 9" (also "O 9.5", "Over9.5"). */
function overUnder(name: string): { kind: 'over' | 'under' | 'exactly'; line: number } | null {
  const m = /^(over|under|exactly|o|u)\s*(\d{1,3}(?:\.\d{1,2})?)$/.exec(norm(name));
  if (!m) return null;
  const kind = m[1] === 'o' ? 'over' : m[1] === 'u' ? 'under' : (m[1] as 'over' | 'under' | 'exactly');
  return { kind, line: Number(m[2]) };
}
/** Two half-stakes on neighbouring lines (a quarter line) → one result. */
export function combineHalves(a: 'won' | 'lost' | 'void', b: 'won' | 'lost' | 'void'): SelectionOutcome {
  if (a === b) return a;
  const pair = [a, b].sort().join('+');
  return pair === 'void+won' ? 'half_won' : pair === 'lost+void' ? 'half_lost' : 'void'; // won+lost cannot happen on neighbouring lines
}
const isQuarter = (line: number) => Math.abs(Math.round(line * 4)) % 2 === 1 && Math.abs(line * 4 - Math.round(line * 4)) < 1e-9;

function totalOnLine(value: number, kind: 'over' | 'under', line: number): 'won' | 'lost' | 'void' {
  if (value === line) return 'void';
  return (value > line) === (kind === 'over') ? 'won' : 'lost';
}
function totalOutcome(value: number, sel: { kind: 'over' | 'under' | 'exactly'; line: number }, threeWayMarket = false): Outcome {
  if (sel.kind === 'exactly') return value === sel.line ? 'won' : 'lost';
  // Quarter line (2.75 = half on 2.5, half on 3): half results possible.
  if (isQuarter(sel.line)) return threeWayMarket ? null : combineHalves(totalOnLine(value, sel.kind, sel.line - 0.25), totalOnLine(value, sel.kind, sel.line + 0.25));
  if (Math.round(sel.line * 2) !== sel.line * 2) return null; // not a whole, half or quarter line
  // Whole line hit exactly: the stake is returned, unless "Exactly" is an option of its own (3-way).
  if (value === sel.line) return threeWayMarket ? 'lost' : 'void';
  return (value > sel.line) === (sel.kind === 'over') ? 'won' : 'lost';
}

/** Home / Draw / Away in any of the feed's spellings. */
function threeWay(name: string): 'home' | 'draw' | 'away' | null {
  const n = norm(name);
  if (n === 'home' || n === '1') return 'home';
  if (n === 'away' || n === '2') return 'away';
  if (n === 'draw' || n === 'x' || n === 'tie') return 'draw';
  return null;
}
const yesNo = (name: string): boolean | null => {
  const n = norm(name);
  return n === 'yes' ? true : n === 'no' ? false : null;
};
const compare = (h: number, a: number) => (h > a ? 'home' : a > h ? 'away' : 'draw');

/** "Home -1.5" / "Away +2" / "1 -1.5" (a handicap on corners or cards). */
function handicap(name: string): { side: Side; line: number } | null {
  const m = /^(home|away|1|2)\s*([+-]?\d{1,2}(?:\.\d{1,2})?)$/.exec(norm(name));
  if (!m) return null;
  return { side: m[1] === 'home' || m[1] === '1' ? 'home' : 'away', line: Number(m[2]) };
}
function handicapOnLine(v: { home: number; away: number }, side: Side, line: number): 'won' | 'lost' | 'void' {
  const mine = side === 'home' ? v.home : v.away;
  const theirs = side === 'home' ? v.away : v.home;
  const diff = mine + line - theirs;
  return diff === 0 ? 'void' : diff > 0 ? 'won' : 'lost';
}
/** Asian handicap on goals, corners or cards: whole lines can be void, quarter lines give half results. */
function handicapOutcome(v: { home: number; away: number }, sel: { side: Side; line: number }): Outcome {
  if (isQuarter(sel.line)) return combineHalves(handicapOnLine(v, sel.side, sel.line - 0.25), handicapOnLine(v, sel.side, sel.line + 0.25));
  if (Math.round(sel.line * 2) !== sel.line * 2) return null;
  return handicapOnLine(v, sel.side, sel.line);
}

/* ---------------- players ---------------- */

const nameParts = (s: string) =>
  norm(s)
    .replace(/[.]/g, ' ')
    .split(' ')
    .filter(Boolean);

/** Same player: same surname and the same first initial ("M. Salah" = "Mohamed Salah"). */
export function samePlayer(a: string, b: string): boolean {
  const x = nameParts(a);
  const y = nameParts(b);
  if (x.length === 0 || y.length === 0) return false;
  if (x.join(' ') === y.join(' ')) return true;
  if (x.at(-1) !== y.at(-1)) return false;
  // One name only on either side ("Neymar"): the surname match is enough.
  if (x.length === 1 || y.length === 1) return true;
  return x[0]![0] === y[0]![0];
}
const played = (f: MatchFacts, player: string): boolean | null => {
  if (!f.players) return null;
  return [...f.players.home, ...f.players.away].some((p) => samePlayer(p, player));
};

/** Goal-scorer markets: won if they scored; void if they did not play; lost otherwise. */
function scorer(f: MatchFacts, selection: string, which: 'anytime' | 'first' | 'last'): Outcome {
  const g = goals(f);
  if (!g) return null;
  const scored = g.filter((x) => x.scorer);
  const n = norm(selection);
  if (/^no (goal ?scorer|goal|scorer)/.test(n) || n === 'none') return scored.length === 0 ? 'won' : 'lost';
  const pick = which === 'anytime' ? scored : which === 'first' ? scored.slice(0, 1) : scored.slice(-1);
  if (pick.some((x) => samePlayer(x.scorer!, selection))) return 'won';
  const p = played(f, selection);
  if (p === null) return null;
  return p ? 'lost' : 'void';
}

/* ---------------- the markets ---------------- */

const HALF = /(1st|first|2nd|second) half|\bhalf ?time\b|\bht\b|\b1h\b|\b2h\b|minute|min\b|period|interval|next|race to|\d+(st|nd|rd|th) (goal|corner|card)/;

/**
 * Result of one selection of a market that has no score-only rule, or null if it cannot be decided
 * automatically. `market` is the market name from the feed ("Corners Over Under", "Anytime Goal
 * Scorer"…), `selection` the option's name ("Over 9.5", "Mohamed Salah"…).
 */
export function autoSettle(market: string, selection: string, f: MatchFacts, opts: { live?: boolean; options?: string[] } = {}): Outcome {
  const m = norm(market.replace(/\s*\((more lines|live)\)\s*$/i, ''));
  const ft = f.ft;

  // Correct score ("Other" / "Any other" wins when the score is none of the listed ones), the team
  // that scores the 2nd, 3rd… goal, and the other full-match goal markets the score decides.
  const goalRule = goalMarkets(m, selection, f, opts.options ?? null);
  if (goalRule !== undefined) return goalRule;

  // Goal lines the score-only rules don't take (whole and quarter lines): Asian handicap and totals.
  if (/^asian handicap$/.test(m)) {
    if (opts.live) return null; // in-play handicaps count only the goals after the bet: staff decide
    const h = handicap(selection);
    return h ? handicapOutcome(ft, h) : null;
  }
  if (/^(goals over\/under|goal line|total goals|over\/under line|over\/under)$/.test(m)) {
    const ou = overUnder(selection);
    return ou && ou.kind !== 'exactly' ? totalOutcome(ft.home + ft.away, ou) : null;
  }
  if (/^total - home$|^home total goals$/.test(m) || /^total - away$|^away total goals$/.test(m)) {
    const ou = overUnder(selection);
    return ou && ou.kind !== 'exactly' ? totalOutcome(/home/.test(m) ? ft.home : ft.away, ou) : null;
  }

  // Goal scorers (normal time; own goals do not count).
  if (/first goal ?scorer|first scorer/.test(m)) return scorer(f, selection, 'first');
  if (/last goal ?scorer|last scorer/.test(m)) return scorer(f, selection, 'last');
  if (/anytime goal ?scorer|anytime scorer|to score anytime|player to score/.test(m)) return scorer(f, selection, 'anytime');

  // Goal markets for one half (or both halves), decided from the half-time and full-time score.
  const pg = periodGoals(m, selection, f, opts.live === true);
  if (pg !== undefined) return pg;

  // Anything else about a part of the match (first 10 minutes, next goal, race to…) is left to staff.
  if (HALF.test(m)) return null;

  // Corners.
  if (/corner/.test(m)) {
    const c = both(f, 'Corner Kicks');
    if (!c) return null;
    const side: Side | null = /^home|home (team )?corners|home total/.test(m) ? 'home' : /^away|away (team )?corners|away total/.test(m) ? 'away' : null;
    if (/1x2|3 ?way result|match corners winner|most corners|corners winner/.test(m) && !/total/.test(m)) {
      const t = threeWay(selection);
      return t ? (t === compare(c.home, c.away) ? 'won' : 'lost') : null;
    }
    if (/handicap/.test(m)) {
      const h = handicap(selection);
      return h ? handicapOutcome(c, h) : null;
    }
    if (/first corner|last corner/.test(m)) return null; // order of corners is not in the data
    const ou = overUnder(selection);
    if (ou) return totalOutcome(side ? c[side] : c.total, ou, /3 ?way/.test(m));
    const oe = norm(selection);
    if (/odd\/even|odd even/.test(m) && (oe === 'odd' || oe === 'even')) return (side ? c[side] : c.total) % 2 === (oe === 'odd' ? 1 : 0) ? 'won' : 'lost';
    return null;
  }

  // Cards: yellow + red cards (a second yellow counts as the red it gives).
  if (/card|booking/.test(m)) {
    const y = both(f, 'Yellow Cards');
    const r = both(f, 'Red Cards');
    if (/red ?card|rcard/.test(m)) {
      if (!r) return null;
      const yn = yesNo(selection);
      return yn === null ? null : (r.total > 0) === yn ? 'won' : 'lost';
    }
    if (!y || !r) return null;
    const cards = { home: y.home + r.home, away: y.away + r.away, total: y.total + r.total };
    const side: Side | null = /^home|home team/.test(m) ? 'home' : /^away|away team/.test(m) ? 'away' : null;
    if (/handicap/.test(m)) {
      const h = handicap(selection);
      return h && /asian/.test(m) ? handicapOutcome(cards, h) : null;
    }
    if (/1x2|most cards/.test(m)) {
      const t = threeWay(selection);
      return t ? (t === compare(cards.home, cards.away) ? 'won' : 'lost') : null;
    }
    const ou = overUnder(selection);
    return ou ? totalOutcome(side ? cards[side] : cards.total, ou, /3 ?way/.test(m)) : null;
  }

  // Shots on target, shots, fouls, offsides (totals for the match or one team).
  const statFor: [RegExp, string][] = [
    [/shots? ?on ?(goal|target)|shotongoal/, 'Shots on Goal'],
    [/total shots|shots total|^shots/, 'Total Shots'],
    [/foul/, 'Fouls'],
    [/offside/, 'Offsides'],
  ];
  for (const [re, type] of statFor) {
    if (!re.test(m)) continue;
    const v = both(f, type);
    if (!v) return null;
    const side: Side | null = /^home|home team|home total/.test(m) ? 'home' : /^away|away team|away total/.test(m) ? 'away' : null;
    if (/1x2|most/.test(m)) {
      const t = threeWay(selection);
      return t ? (t === compare(v.home, v.away) ? 'won' : 'lost') : null;
    }
    const ou = overUnder(selection);
    return ou ? totalOutcome(side ? v[side] : v.total, ou, /3 ?way/.test(m)) : null;
  }

  // Goals: markets the score (and the order of goals) decides.
  if (/team to score first|first team to score|to score first/.test(m) || /team to score last|last team to score|to score last/.test(m)) {
    const g = goals(f);
    if (!g) return null;
    const t = threeWay(selection) ?? (/^no ?goal|none|neither/.test(norm(selection)) ? 'draw' : null);
    if (!t) return null;
    const goal = /last/.test(m) ? g.at(-1) : g[0];
    const who = goal ? goal.side : 'draw';
    return t === who ? 'won' : 'lost';
  }
  if (/own goal/.test(m)) {
    if (!f.events) return null;
    const yn = yesNo(selection);
    return yn === null ? null : normalTime(f).some((e) => e.type === 'own_goal') === yn ? 'won' : 'lost';
  }
  if (/home team (to )?score|home to score|home team score a goal/.test(m)) {
    const yn = yesNo(selection);
    return yn === null ? null : (ft.home > 0) === yn ? 'won' : 'lost';
  }
  if (/away team (to )?score|away to score|away team score a goal/.test(m)) {
    const yn = yesNo(selection);
    return yn === null ? null : (ft.away > 0) === yn ? 'won' : 'lost';
  }
  if (/home team exact goals|home exact goals/.test(m) || /away team exact goals|away exact goals/.test(m) || /^exact goals|total goals exact/.test(m)) {
    const v = /home/.test(m) ? ft.home : /away/.test(m) ? ft.away : ft.home + ft.away;
    const n = norm(selection);
    const exact = /^(\d{1,2})$/.exec(n);
    if (exact) return Number(exact[1]) === v ? 'won' : 'lost';
    const plus = /^(\d{1,2})\s*(\+|or more)$/.exec(n);
    if (plus) return v >= Number(plus[1]) ? 'won' : 'lost';
    return null;
  }
  if (/winning margin/.test(m)) {
    const n = norm(selection);
    const diff = ft.home - ft.away;
    if (/^(draw|tie|x)$/.test(n)) return diff === 0 ? 'won' : 'lost';
    if (/^score ?draw$/.test(n)) return diff === 0 && ft.home > 0 ? 'won' : 'lost';
    if (/^(no ?goals?|0-0)$/.test(n)) return ft.home + ft.away === 0 ? 'won' : 'lost';
    const by = /^(home|away|1|2) by (\d{1,2})(\+| or more)?$/.exec(n);
    if (!by) return null;
    const margin = by[1] === 'home' || by[1] === '1' ? diff : -diff;
    const k = Number(by[2]);
    return (by[3] ? margin >= k : margin === k) ? 'won' : 'lost';
  }
  if (/home odd\/even|home odd even/.test(m) || /away odd\/even|away odd even/.test(m)) {
    const v = /home/.test(m) ? ft.home : ft.away;
    const n = norm(selection);
    if (n !== 'odd' && n !== 'even') return null;
    return v % 2 === (n === 'odd' ? 1 : 0) ? 'won' : 'lost';
  }
  if (/total goals.*both teams|goals.*btts|both teams.*total/.test(m)) {
    // "o/yes 2.5", "Over/Yes 2.5", "Under & No 3.5"
    const x = /^(o|u|over|under)\s*(?:\/|&|and)\s*(yes|no)\s*(\d{1,2}\.5)$/.exec(norm(selection));
    if (!x) return null;
    const over = x[1]!.startsWith('o');
    const btts = ft.home > 0 && ft.away > 0;
    return (ft.home + ft.away > Number(x[3])) === over && btts === (x[2] === 'yes') ? 'won' : 'lost';
  }
  if (/total goals.*3 ?way|goals 3 ?way/.test(m)) {
    const ou = overUnder(selection);
    return ou ? totalOutcome(ft.home + ft.away, ou, true) : null;
  }
  if (/to win either half|win either half/.test(m) || /win both halves/.test(m)) {
    if (!f.ht) return null;
    const h2 = { home: ft.home - f.ht.home, away: ft.away - f.ht.away };
    if (h2.home < 0 || h2.away < 0) return null;
    const halves = [compare(f.ht.home, f.ht.away), compare(h2.home, h2.away)];
    if (/both/.test(m)) {
      const team: Side | null = /^home/.test(m) ? 'home' : /^away/.test(m) ? 'away' : null;
      if (team) {
        const yn = yesNo(selection);
        return yn === null ? null : halves.every((h) => h === team) === yn ? 'won' : 'lost';
      }
      return null;
    }
    const t = threeWay(selection);
    return t === 'home' || t === 'away' ? (halves.includes(t) ? 'won' : 'lost') : null;
  }
  return null;
}

/* ---------------- full-match goal markets ---------------- */

const scoreOf = (s: string): Score | null => {
  const x = /^(\d{1,2})\s*[:\-–]\s*(\d{1,2})$/.exec(s.trim());
  return x ? { home: Number(x[1]), away: Number(x[2]) } : null;
};
const isOther = (s: string) => /^(any ?)?other( score)?s?$|^other result$/.test(norm(s));

/** The goals of the part of the match a market is about: whole match, 1st half or 2nd half. */
function periodScore(m: string, f: MatchFacts): Score | null | undefined {
  if (/(1st|first) half|\bht\b|\b1h\b|half ?time/.test(m)) return f.ht;
  if (/(2nd|second) half|\b2h\b/.test(m)) {
    const hv = halves(f);
    return hv ? hv.h2 : null;
  }
  return /minute|min\b|period|interval|next|race to/.test(m) ? undefined : f.ft;
}

/** Goal counts such as "3", "4+", "4 or more", "more 4", "over 4", "0-1", "2-3" (multigoals). */
function countPick(sel: string, v: number, options: string[] | null): Outcome {
  const n = norm(sel);
  const exact = /^(\d{1,2})$/.exec(n);
  if (exact) return Number(exact[1]) === v ? 'won' : 'lost';
  const plus = /^(\d{1,2})\s*(\+|or more|and more|and over)$/.exec(n);
  if (plus) return v >= Number(plus[1]) ? 'won' : 'lost';
  // "more 2" is read as "3 or more" only when "2" is an option of its own (otherwise it is unclear).
  const more = /^(more|more than|over)\s*(\d{1,2})$/.exec(n);
  if (more) return options?.some((o) => norm(o) === more[2]) ? (v > Number(more[2]) ? 'won' : 'lost') : null;
  const range = /^(\d{1,2})\s*[-–]\s*(\d{1,2})$/.exec(n);
  if (range) return v >= Number(range[1]) && v <= Number(range[2]) ? 'won' : 'lost';
  return null;
}

/**
 * Full-match goal markets the final score (or the order of goals) decides. Returns undefined when the
 * market is not one of these, null when it is but cannot be decided.
 */
function goalMarkets(m: string, selection: string, f: MatchFacts, options: string[] | null): Outcome | undefined {
  if (/corner|card|booking|shot|foul|offside|scorer|player|minute|min\b|race to|interval/.test(m)) return undefined;
  const sel = norm(selection);
  const ft = f.ft;
  const team: Side | null = /\bhome\b/.test(m) ? 'home' : /\baway\b/.test(m) ? 'away' : null;

  // Which team scores the 2nd (3rd…) goal: from the order of goals.
  const nth = /(\d+)(st|nd|rd|th) goal/.exec(m);
  if (nth && /team|which|to score|scores?\b/.test(m) && !/half/.test(m)) {
    const g = goals(f);
    if (!g) return null;
    const t = threeWay(sel) ?? (/^(no ?goal|none|neither|no)$/.test(sel) ? 'draw' : null);
    if (!t) return null;
    const goal = g[Number(nth[1]) - 1];
    return t === (goal ? goal.side : 'draw') ? 'won' : 'lost';
  }

  // Correct score, for the match or one half. "Other" needs the list of offered scores.
  if (/correct score|exact score|final score|^score$/.test(m)) {
    const sc = periodScore(m, f);
    if (sc === undefined) return undefined;
    if (!sc) return null;
    if (isOther(selection)) {
      if (!options) return null;
      const listed = options.map(scoreOf).filter((x): x is Score => x !== null);
      if (listed.length === 0) return null;
      return listed.some((x) => x.home === sc.home && x.away === sc.away) ? 'lost' : 'won';
    }
    const pick = scoreOf(selection);
    if (!pick) return undefined;
    return pick.home === sc.home && pick.away === sc.away ? 'won' : 'lost';
  }

  // Half-time / full-time: "Home/Draw", "1/X"…
  if (/^(half ?time ?\/ ?full ?time|ht ?\/ ?ft|half time full time)$/.test(m)) {
    if (!f.ht) return null;
    const hf = sel.split(/\s*[\/&-]\s*/).map(threeWay);
    if (hf.length !== 2 || !hf[0] || !hf[1]) return null;
    return hf[0] === compare(f.ht.home, f.ht.away) && hf[1] === compare(ft.home, ft.away) ? 'won' : 'lost';
  }

  // The rest are about the whole match only (half markets have their own rules).
  if (/(1st|first|2nd|second) half|\bht\b|\b1h\b|\b2h\b|half ?time|period|next/.test(m) && !/highest scoring half|both halves/.test(m)) return undefined;

  // Highest scoring half (match or one team): "1st Half", "2nd Half", "Draw/Equal".
  if (/highest scoring half|half with (the )?most goals/.test(m)) {
    const hv = halves(f);
    if (!hv) return null;
    const a = team ? hv.h1[team] : hv.h1.home + hv.h1.away;
    const b = team ? hv.h2[team] : hv.h2.home + hv.h2.away;
    const want = /^(1st|first)( half)?$|^1$/.test(sel) ? 'h1' : /^(2nd|second)( half)?$|^2$/.test(sel) ? 'h2' : /^(draw|equal|x|tie|same)$/.test(sel) ? 'eq' : null;
    if (!want) return null;
    return want === (a > b ? 'h1' : b > a ? 'h2' : 'eq') ? 'won' : 'lost';
  }

  // Result and both teams to score / result and total goals ("Home/Yes", "Draw & Over 2.5").
  const parts = sel.split(/\s*(?:\/|&| and )\s*/);
  if (/result|1x2|winner/.test(m) && /both teams|btts|goals|total|over|under/.test(m) && parts.length === 2) {
    const t = threeWay(parts[0]!);
    if (!t) return undefined;
    const won3 = t === compare(ft.home, ft.away);
    const yn = yesNo(parts[1]!);
    if (yn !== null) return won3 && (ft.home > 0 && ft.away > 0) === yn ? 'won' : 'lost';
    const ou = overUnder(parts[1]!);
    if (!ou || ou.kind === 'exactly' || Number.isInteger(ou.line) || Math.round(ou.line * 2) !== ou.line * 2) return null;
    return won3 && (ft.home + ft.away > ou.line) === (ou.kind === 'over') ? 'won' : 'lost';
  }

  if (/^both teams (to )?score( goals?)?$|^btts$|^gg\/ng$|^goal\/no goal$/.test(m)) {
    const yn = yesNo(sel);
    return yn === null ? null : (ft.home > 0 && ft.away > 0) === yn ? 'won' : 'lost';
  }
  if (/^(goals |total goals |match goals )?odd\/even$|^odd\/even goals$/.test(m)) {
    if (sel !== 'odd' && sel !== 'even') return null;
    return (ft.home + ft.away) % 2 === (sel === 'odd' ? 1 : 0) ? 'won' : 'lost';
  }
  if (/clean sheet/.test(m)) {
    if (!team) return undefined;
    const yn = yesNo(sel);
    return yn === null ? null : (ft[team === 'home' ? 'away' : 'home'] === 0) === yn ? 'won' : 'lost';
  }
  if (/win to nil|to win to nil|wins to nil/.test(m)) {
    const nil = (side: Side) => ft[side] > ft[side === 'home' ? 'away' : 'home'] && ft[side === 'home' ? 'away' : 'home'] === 0;
    if (team) {
      const yn = yesNo(sel);
      return yn === null ? null : nil(team) === yn ? 'won' : 'lost';
    }
    const t = threeWay(sel);
    if (t === 'home' || t === 'away') return nil(t) ? 'won' : 'lost';
    if (/^(neither|no|none)$/.test(sel)) return !nil('home') && !nil('away') ? 'won' : 'lost';
    return null;
  }
  if (/multi ?goals|goal range|goals range|how many goals|exact goals|goals number|number of goals/.test(m)) {
    return countPick(selection, team ? ft[team] : ft.home + ft.away, options);
  }
  if (/^(match goals|total goals|goals over\/under|over\/under|goal line|over\/under line)$/.test(m) || (team && /goal line|total goals|team goals|^(home|away) total$/.test(m))) {
    const ou = overUnder(sel);
    return ou ? totalOutcome(team ? ft[team] : ft.home + ft.away, ou) : undefined;
  }
  if (/^draw no bet$|^dnb$/.test(m)) {
    const t = threeWay(sel);
    if (t !== 'home' && t !== 'away') return null;
    const res = compare(ft.home, ft.away);
    return res === 'draw' ? 'void' : res === t ? 'won' : 'lost';
  }
  if (/^double chance$/.test(m)) {
    const picks = parts.map(threeWay);
    const map: Record<string, ('home' | 'draw' | 'away')[]> = { '1x': ['home', 'draw'], '12': ['home', 'away'], x2: ['draw', 'away'] };
    const set = picks.every((x) => x) && picks.length === 2 ? (picks as ('home' | 'draw' | 'away')[]) : map[sel.replace(/\s|\//g, '')] ?? null;
    if (!set) return null;
    return set.includes(compare(ft.home, ft.away)) ? 'won' : 'lost';
  }
  return undefined;
}

/* ---------------- goal markets for a half ---------------- */

/** Goals scored in each half (null if the half-time score is unknown or does not fit the final score). */
function halves(f: MatchFacts): { h1: Score; h2: Score } | null {
  if (!f.ht) return null;
  const h2 = { home: f.ft.home - f.ht.home, away: f.ft.away - f.ht.away };
  return h2.home < 0 || h2.away < 0 ? null : { h1: f.ht, h2 };
}

/**
 * Goal markets about the 1st or 2nd half, and "to score in both halves". Returns undefined when the
 * market is not one of these (other rules then apply), null when it is but cannot be decided.
 * Markets that depend on when the bet was placed or on minutes (next goal, race to, first 10 minutes)
 * are never taken here.
 */
function periodGoals(m: string, selection: string, f: MatchFacts, live: boolean): Outcome | undefined {
  if (/minute|min\b|next|race to|\d+(st|nd|rd|th) goal|interval|period|corner|card|booking|shot|foul|offside|scorer|player/.test(m)) return undefined;
  const sel = norm(selection);

  // Scoring in both halves (whole match).
  if (/(score|scoring|scores) in both halves/.test(m)) {
    const hv = halves(f);
    if (!hv) return null;
    const both = (side: Side) => hv.h1[side] > 0 && hv.h2[side] > 0;
    if (/both teams/.test(m)) {
      const yn = yesNo(sel);
      return yn === null ? null : (both('home') && both('away')) === yn ? 'won' : 'lost';
    }
    const team: Side | null = /\bhome\b/.test(m) ? 'home' : /\baway\b/.test(m) ? 'away' : null;
    if (team) {
      const yn = yesNo(sel);
      return yn === null ? null : both(team) === yn ? 'won' : 'lost';
    }
    const t = threeWay(sel);
    return t === 'home' || t === 'away' ? (both(t) ? 'won' : 'lost') : null;
  }

  const period = /(1st|first) half|\b1h\b|half ?time|\bht\b/.test(m) ? 'h1' : /(2nd|second) half|\b2h\b/.test(m) ? 'h2' : null;
  if (!period) return undefined;
  const hv = halves(f);
  if (!hv) return null;
  const s = hv[period];
  const total = s.home + s.away;

  // Combos: "Halftime Result/Total Goals" (Home/Over 1.5), "Halftime Result/Both Teams Score" (Home/Yes).
  const combo = /^(home|draw|away|1|x|2)\s*(?:\/|&|and)\s*(.+)$/.exec(sel);
  if (combo && /result|winner|1x2/.test(m) && /total|over|under|goals|both teams|btts/.test(m)) {
    const r = threeWay(combo[1]!);
    if (!r) return null;
    const rest = combo[2]!;
    let second: boolean | null = null;
    const ou = overUnder(rest);
    if (ou) {
      // Only .5 lines: a whole line hit exactly has no clear result in a combo.
      if (ou.kind === 'exactly' || Math.round(ou.line * 2) !== ou.line * 2 || Number.isInteger(ou.line)) return null;
      second = (total > ou.line) === (ou.kind === 'over');
    } else if (yesNo(rest) !== null) second = (s.home > 0 && s.away > 0) === yesNo(rest);
    if (second === null) return null;
    return r === compare(s.home, s.away) && second ? 'won' : 'lost';
  }

  if (/handicap/.test(m)) {
    if (live || !/asian/.test(m)) return null; // in-play handicaps and 3-way handicaps: staff decide
    const h = handicap(sel);
    return h ? handicapOutcome(s, h) : null;
  }

  const team: Side | null = /\bhome\b/.test(m) ? 'home' : /\baway\b/.test(m) ? 'away' : null;
  if (team && /(to )?score|score a goal/.test(m) && !/total|over|under|exact|odd|even|clean|nil/.test(m)) {
    const yn = yesNo(sel);
    return yn === null ? null : (s[team] > 0) === yn ? 'won' : 'lost';
  }
  if (/clean sheet/.test(m) && team) {
    const yn = yesNo(sel);
    return yn === null ? null : (s[team === 'home' ? 'away' : 'home'] === 0) === yn ? 'won' : 'lost';
  }
  if (/both teams/.test(m)) {
    const yn = yesNo(sel);
    return yn === null ? null : (s.home > 0 && s.away > 0) === yn ? 'won' : 'lost';
  }
  if (/odd|even/.test(m)) {
    if (sel !== 'odd' && sel !== 'even') return null;
    return (team ? s[team] : total) % 2 === (sel === 'odd' ? 1 : 0) ? 'won' : 'lost';
  }
  if (/exact goals|goals number|exact number/.test(m)) {
    const v = team ? s[team] : total;
    const exact = /^(\d{1,2})$/.exec(sel);
    if (exact) return Number(exact[1]) === v ? 'won' : 'lost';
    const plus = /^(\d{1,2})\s*(\+|or more)$/.exec(sel);
    return plus ? (v >= Number(plus[1]) ? 'won' : 'lost') : null;
  }
  if (/correct score|exact score/.test(m)) {
    const cs = /^(\d{1,2})\s*[:\s-]\s*(\d{1,2})$/.exec(sel);
    return cs ? (Number(cs[1]) === s.home && Number(cs[2]) === s.away ? 'won' : 'lost') : null;
  }
  const ou = overUnder(sel);
  if (ou && /total|over|under|goal ?line|goals/.test(m)) return totalOutcome(team ? s[team] : total, ou, /3 ?way/.test(m));
  if (/double chance/.test(m)) {
    const r = compare(s.home, s.away);
    const dc = sel.replace(/\s+/g, '');
    const map: Record<string, string[]> = { '1x': ['home', 'draw'], 'home/draw': ['home', 'draw'], 'x2': ['draw', 'away'], 'draw/away': ['draw', 'away'], '12': ['home', 'away'], 'home/away': ['home', 'away'] };
    const ok = map[dc];
    return ok ? (ok.includes(r) ? 'won' : 'lost') : null;
  }
  if (/draw no bet/.test(m)) {
    const t = threeWay(sel);
    if (t !== 'home' && t !== 'away') return null;
    const r = compare(s.home, s.away);
    return r === 'draw' ? 'void' : r === t ? 'won' : 'lost';
  }
  if (/winner|result|1x2|3 ?way/.test(m)) {
    const t = threeWay(sel);
    return t ? (t === compare(s.home, s.away) ? 'won' : 'lost') : null;
  }
  return null;
}

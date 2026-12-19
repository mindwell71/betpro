import { describe, expect, it } from 'vitest';
import { parseMarkets } from '../src/sports-data/api-football.client';

/** A full pre-match feed for one match, in API-Football's shape (bet ids and names as the API sends them). */
const ou = (from: number, to: number, step: number) => {
  const out: { value: string; odd: string }[] = [];
  for (let l = from; l <= to + 1e-9; l += step) {
    const line = String(Math.round(l * 100) / 100);
    out.push({ value: `Over ${line}`, odd: (1.2 + l / 3).toFixed(2) }, { value: `Under ${line}`, odd: (1.1 + 6 / (l + 1)).toFixed(2) });
  }
  return out;
};
const ah = (lines: number[]) => lines.flatMap((l) => [{ value: `Home ${l > 0 ? '+' : ''}${l}`, odd: '1.90' }, { value: `Away ${-l > 0 ? '+' : ''}${-l}`, odd: '1.95' }]);
const scores = ['1:0', '2:0', '2:1', '0:0', '1:1', '2:2', '0:1', '0:2', '1:2', '3:0', '3:1', '3:2', '0:3', '1:3', '2:3', '4:0', '4:1', '0:4'].map((v, i) => ({ value: v, odd: (6 + i).toFixed(2) }));

const FEED = [
  { id: 1, name: 'Match Winner', values: [{ value: 'Home', odd: '2.10' }, { value: 'Draw', odd: '3.40' }, { value: 'Away', odd: '3.30' }] },
  { id: 2, name: 'Home/Away', values: [{ value: 'Home', odd: '1.50' }, { value: 'Away', odd: '2.50' }] },
  { id: 4, name: 'Asian Handicap', values: ah([-2, -1.75, -1.5, -1.25, -1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1, 1.5, 2]) },
  // Half, whole and quarter lines from 0.5 to 6.5, as bookmakers list them.
  { id: 5, name: 'Goals Over/Under', values: ou(0.5, 6.5, 0.25) },
  { id: 6, name: 'Goals Over/Under First Half', values: ou(0.5, 3.5, 0.5) },
  { id: 8, name: 'Both Teams Score', values: [{ value: 'Yes', odd: '1.80' }, { value: 'No', odd: '1.95' }] },
  { id: 10, name: 'Exact Score', values: [...scores, { value: 'Any Other Home Win', odd: '15.00' }, { value: 'Any Other Away Win', odd: '26.00' }] },
  { id: 12, name: 'Double Chance', values: [{ value: 'Home/Draw', odd: '1.30' }, { value: 'Home/Away', odd: '1.33' }, { value: 'Draw/Away', odd: '1.65' }] },
  { id: 16, name: 'Total - Home', values: ou(0.5, 4.5, 0.5) },
  { id: 17, name: 'Total - Away', values: ou(0.5, 4.5, 0.5) },
  { id: 38, name: 'Exact Goals Number', values: [...['0', '1', '2', '3', '4', '5'].map((v) => ({ value: v, odd: '5.00' })), { value: 'more 6', odd: '21.00' }] },
  { id: 45, name: 'Corners Over Under', values: ou(7.5, 12.5, 1) },
  { id: 80, name: 'Cards Over/Under', values: ou(2.5, 6.5, 1) },
  { id: 15, name: 'Goal Line', values: ou(2, 3, 0.25) },
  { id: 92, name: 'Anytime Goal Scorer', values: ['A. Striker', 'B. Winger', 'C. Midfielder', 'D. Defender'].map((v) => ({ value: v, odd: '3.50' })) },
];

describe('every option in the feed reaches players', () => {
  const parsed = parseMarkets(FEED);
  const offered = parsed.reduce((n, m) => n + m.selections.length, 0);
  // Goal over/under bets keep only their 0.5–4.5 lines; "Goal Line" is not offered at all.
  const GOAL_OU = new Set([5, 6, 16, 17]);
  const kept = (b: (typeof FEED)[number]) =>
    b.id === 15 ? 0 : new Set(b.values.map((v) => v.value).filter((v) => !GOAL_OU.has(b.id) || /^(Over|Under) [0-4]\.5$/.test(v))).size;
  const sent = FEED.reduce((n, b) => n + kept(b), 0);

  it('no other option is lost: lines without an automatic rule are offered too, settled by staff', () => {
    expect(offered).toBe(sent);
  });

  it('total goals go up to 4.5 only; higher, whole and quarter lines and "Goal Line" are not offered', () => {
    const keys = parsed.map((m) => m.key);
    for (const l of [0, 1, 2, 3, 4]) expect(keys).toContain(`over_under_${l}_5`);
    for (const l of [5, 6]) expect(keys).not.toContain(`over_under_${l}_5`);
    expect(parsed.some((m) => /goal line|over\/under.*more lines|total - (home|away).*more lines/i.test(m.name))).toBe(false);
    expect(parsed.some((m) => m.key === 'af_15')).toBe(false);
    expect(parsed.find((m) => m.name === 'Asian Handicap (more lines)')!.selections.map((s) => s.name)).toContain('Home -0.75');
    expect(parsed.find((m) => m.name === 'Exact Score (more lines)')!.selections.map((s) => s.name)).toEqual(['Any Other Home Win', 'Any Other Away Win']);
  });

  it('15 bets from the feed become 40 markets to pick from (each half-goal line on its own)', () => {
    expect(parsed.length).toBe(40);
  });

  it('options sent as numbers (API-Football does this for exact goals) are read, never crash the import', () => {
    const asNumbers = [
      { id: 1, name: 'Match Winner', values: [{ value: 'Home', odd: '2.10' }, { value: 'Draw', odd: '3.40' }, { value: 'Away', odd: '3.30' }] },
      { id: 38, name: 'Exact Goals Number', values: [0, 1, 2, 3, 4, 5].map((n) => ({ value: n, odd: '5.00' })) },
      { id: 40, name: 'Home Team Exact Goals Number', values: [0, 1, 2].map((n) => ({ value: n, odd: 3 })) },
      { id: 99, name: null, values: [{ value: null, odd: '2' }, { value: 'Yes', odd: undefined }] },
    ] as unknown as Parameters<typeof parseMarkets>[0];
    const out = parseMarkets(asNumbers);
    expect(out.map((m) => m.key)).toEqual(['1x2', 'exact_goals', 'af_40']);
    expect(out.find((m) => m.key === 'exact_goals')!.selections.map((s) => s.label)).toEqual(['0', '1', '2', '3', '4', '5']);
    expect(out.find((m) => m.key === 'af_40')!.selections.map((s) => [s.name, s.odds])).toEqual([['0', 3], ['1', 3], ['2', 3]]);
  });
});

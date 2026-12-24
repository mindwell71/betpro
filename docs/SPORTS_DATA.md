# Sports data: API-Football fetching plan (75,000 requests/day)

BetProStar imports fixtures, odds, live scores, live match events and statistics, league tables and
team information from [API-Football v3](https://www.api-football.com/documentation-v3). A separate
**worker** process (`node dist/worker.js`, compose service `worker`) does all calls; the website
never calls API-Football directly. Everything fetched is stored in PostgreSQL and shared by every
visitor: one request serves all customers.

**Aim:** the most football data for the fewest requests, without losing live-betting accuracy.

## Quota, reserve and fetching hours

- Plan: **75,000 requests per day** (`API_FOOTBALL_DAILY_LIMIT=75000`). The counter resets at
  **00:00 UTC = 02:00 CAT** (`API_FOOTBALL_RESET_UTC_HOUR=0`).
- **Nothing is held back**: unused requests expire at the reset, so all 75,000 are planned for the jobs
  (`API_FOOTBALL_RESERVE_PERCENT=0`; set a percentage to keep some back). The worker never goes over the
  limit, and API-Football's own `x-ratelimit-requests-remaining` counter is the final check.
- **Fetching hours: 02:00 to midnight, Zimbabwe time** (`SYNC_OPERATING_HOURS=02-24`). No API request
  is made from midnight to 02:00. Tickets are still settled from the results already stored.
- **Per-minute limit:** requests are spaced to stay under **450 a minute**
  (`API_FOOTBALL_MAX_PER_MINUTE`). If API-Football says the minute's requests are used up (or answers
  429), the worker waits for the next minute.

## Fetching frequencies

| Data | Endpoint (bulk) | How often | Requests per run |
|---|---|---|---|
| All live fixtures and scores | `/fixtures?live=all` | every **8 s** | 1 (all live matches) |
| Live odds | `/odds/live` | every **5 s** | 1 (all live matches) |
| Live match events and statistics | `/fixtures?ids=…` | every **20 s** | 1 per 20 live matches |
| Results of finished matches | `/fixtures?ids=…` | every **30 s** | 1 per 20 matches |
| Upcoming fixtures (today + 7 days) | `/fixtures?date=…` | every **5 min** | 8 (1 per day, every league) |
| Pre-match odds, next 48 h | `/odds?date=…&page=n` | every **30 min** | 1 per 10 matches |
| Pre-match odds, days 2–7 | `/odds?date=…&page=n` | every **90 min** (after the 48 h run) | 1 per 10 matches |
| Odds of matches with no or few markets (all 7 days) | `/odds?fixture=…` | after each odds run | 1 per match, at most `SYNC_ODDS_FILL_MAX_PER_RUN` (1,000) a run; no prices first; asked again after each odds run until it has odds |
| League standings | `/standings?league=&season=` | every **30 min** | 1 per league with matches this week |
| Head to head (earlier meetings) | `/fixtures/headtohead?h2h=…&last=10` | every **hour**, each match once a day | 1 per match in the next 48 h, at most `SYNC_H2H_MAX_PER_RUN` (150) |
| Team information | `/teams?league=&season=` | **once a day** per league | 1 per league with matches this week |
| League information | `/leagues` | **once a day** | 1 (every league and country) |

All intervals are settings: `SYNC_LIVE_SCORES_SECONDS`, `SYNC_LIVE_ODDS_SECONDS`,
`SYNC_LIVE_DETAILS_SECONDS`, `SYNC_RESULTS_SECONDS`, `SYNC_FIXTURES_MINUTES`,
`SYNC_ODDS_NEAR_MINUTES`, `SYNC_ODDS_FAR_MINUTES`, `SYNC_STANDINGS_MINUTES`, `SYNC_TEAMS_HOURS`, `SYNC_H2H_MINUTES`.
Each team's recent results (form) on the match page come from matches already stored: no request.

## Saving requests

- **Bulk endpoints only.** All live matches in one request; all matches of a day in one request; 20
  matches per `/fixtures?ids=` request. The one exception: upcoming matches (next 7 days, soonest
  first, those with no prices at all before thin ones) with fewer than `SYNC_ODDS_FILL_BELOW_MARKETS` (40) open markets get their odds fetched on
  their own, which can bring markets the by-date pages leave out; a later by-date page never closes
  markets that fetch added in the last 4 hours. A match with only a few markets after that simply has
  few markets published by the bookmakers yet (they add more as kick-off gets closer). League tables and teams have
  no bulk endpoint, so they are fetched only for leagues with matches in the next 7 days, at most
  `SYNC_STANDINGS_MAX_PER_RUN` (400) tables an hour, top leagues and the oldest tables first.
- **Quiet periods:** live scores are fetched only while a match is on, or due to start within 10
  minutes; live odds and live events only while a match is live. On a quiet night no live requests are
  made at all.
- **Completed matches are not fetched again:** odds only for matches not yet started, live data only
  for live matches, results only until the final score is stored.
- **No duplicates:** each job runs one at a time; a long odds run carries on next time from the page
  where it stopped instead of starting again.
- **Priorities:** live matches first (every 30–60 s), then fixtures in the next 48 hours (their odds
  run first), then later days.
- **Morning start:** the moment fetching opens at 02:00 Zimbabwe time (new day's requests), the worker
  refreshes fixtures, then fetches odds for the next 48 hours (pages, then any match still without
  prices), then days 2–7, so early players find prices ready. The later days never run while the
  48-hour run is still going.

## The daily plan (all 75,000 requests)

| Data | Daily share | Typical use |
|---|---|---|
| Live fixtures and scores | 10,000 | ≤ 9,900 (8 s, only while matches are on) |
| Live odds | 16,000 | ≤ 15,840 (5 s) |
| Live events and statistics | 12,000 | 3,960 per 20 live matches |
| Results | 3,500 | ≈ 2,600–4,000 |
| Upcoming fixtures | 2,500 | 2,112 |
| Pre-match odds, next 48 h | 15,000 | ≈ 9,600 |
| Pre-match odds, days 2–7 | 8,000 | ≈ 7,000 |
| League standings | 4,500 | 1 per league every 30 min |
| Head to head | 2,000 | 1 per match in the next 48 h, once a day |
| Team information | 1,250 | 1 per league per day |
| League information | 250 | 1 |
| **Total** | **75,000** | spare requests one job leaves are used by the others |

Before every request the worker checks that the job is within its share for this point of the
fetching day (plus one run's worth ahead for bulk jobs such as odds). A job at its own limit may
borrow requests other jobs left unused, and the day as a whole never goes past the limit. After a
restart the worker reloads today's usage from the `sync_runs` table.

## Admin dashboard

The Dashboard shows the daily allowance, requests used today, remaining requests, the reserve, failed
runs, the fetching hours, and for every endpoint: how often it is fetched, requests used today
against its share, failed runs and the last success, with a **Sync now** button. API errors from today
are listed underneath.

## Live betting safety

- Live prices are refreshed every 10 s. Prices older than **45 s** (`LIVE_ODDS_MAX_AGE_SECONDS`;
  never less than the refresh interval + 15 s) are treated as suspended and bets are refused.
- Selections the bookmaker suspends, and whole matches API-Football marks `blocked`/`stopped`, are
  closed immediately.
- After a goal, prices lock for 60 s. Every live bet waits **5 s** (`LIVE_BET_DELAY_SECONDS`) and is
  re-checked; if the price moved or the market closed the bet is refused.
- Markets settle on the 90-minute score (extra time and penalties do not count).

## Tuning

To import only some leagues, set `API_FOOTBALL_LEAGUES` to their ids (e.g. `39,140,135,78,61,2,3`);
this also reduces odds pages and tables.

## Countries, leagues and Top matches

- Once a day (and with **Import now** on the Dashboard) every country and **all** its leagues and
  cups that API-Football covers are imported (`/leagues`, 1 request), including leagues between
  seasons. Logos and flags come with them. The worker checks hourly, so if the key was added late or
  an import failed, it is tried again within the hour.
- Players see a league on the website when it has upcoming or live matches with odds. Matches are
  imported for every league for the next `API_FOOTBALL_DAYS_AHEAD` days (default 7).
- Fixtures are imported for today and the next 7 days (`API_FOOTBALL_DAYS_AHEAD`), with their odds.
  **A match is only shown on the website when it has odds**: before kick-off at least one open
  market, in play at least one market (it may show a padlock for a moment).
- Admin → **Leagues**: search by league or country, filter by country, star a league to make it a
  **top league**, and set its order. Matches in top leagues appear in **Top matches** on the home
  page, together with matches starred on the Matches page.

## Markets

Every market API-Football sends is imported, from every bookmaker.

- **Settled automatically** from the 90-minute and half-time scores: match result, double chance, draw no bet,
  both teams to score, all total-goals lines, team totals, 1st/2nd half markets, half-time/full-time, correct
  score, Asian handicap (whole and half lines), result combos, odd/even, clean sheet, win to nil, exact goals and
  highest scoring half. Half-time markets wait for the official half-time score.
- **Settled from the final match data** ("More markets": corners, cards, shots on target, fouls, offsides,
  goal scorers, team to score first/last, winning margin, own goal…). They are stored as
  `af_<API-Football bet id>` with API-Football's own names, and decided by `autoSettle` (packages/shared/src/
  auto-settle.ts) from the **final** statistics, events and line-ups, fetched once a few minutes after the final
  whistle. A missing figure is never read as 0; matches that went to extra time are not settled from statistics.
- **Settled by staff**: anything the data cannot decide with certainty (a market the rules don't know, a quarter
  line, a match with no statistics…). It appears in the admin panel under **Settle markets** (with a count in the
  menu). Staff check the official match information, mark every option Won, Lost or Void (or "Void whole
  market"), and the tickets are settled at once. A result can be entered only once, and is recorded in the audit
  log. **Nothing is voided because data is missing**: the selection stays pending until verified data or a staff
  result arrives.
- **When**: tickets are settled `SETTLE_DELAY_MINUTES` (5) after the final whistle; the settle job runs every
  minute.
- **Results**: Won, Lost, Void (stake returned), **Half won** and **Half lost** (quarter lines such as Asian
  handicap −0.25 or over 2.75: half the stake on each neighbouring line). In an accumulator a void selection is
  removed (counts at 1.00), half won counts at (1 + odds) ÷ 2 and half lost at 0.50; any lost selection loses the
  ticket. Staff can enter all five results on **Settle markets**.
- **Settlement history**: every decision is stored in `settlement_history` (what decided it: official score,
  final statistics, staff result, match rule, correction, or an automatic correction from the feed; the data
  used; who and why). Admin → **Bets** → ticket number shows it.
- **Corrections**: on the same page staff can correct any selection with a reason. The ticket is recalculated at
  once: what it paid is taken back (the main balance may go below zero if the winnings were already spent; the
  player then can't bet or withdraw until a deposit covers it) and it is settled again. Each settlement round has
  its own ledger references (`payout:ticket:<id>:v<n>`), so nothing is ever paid twice. Cashed-out tickets are
  final. For a bonus ticket whose earlier result moved bonus money, the result is corrected and recorded, and
  staff adjust the bonus account by hand (shown on the page).
- **Official corrections**: finished matches with bets are fetched again about an hour after the end; if the
  score, half-time score or statistics changed, every selection settled from them is re-checked and corrected
  automatically (recorded as an automatic correction, and the player is notified).
- **Other sports**: the sports data feed connected today covers football. Quarter, set and period markets
  (basketball, tennis, ice hockey…) need a feed for those sports; without one their markets are not offered. These markets are pre-match only (they close at kick-off) and tickets with them can't
  be cashed out.

Players can search markets and switch between sections on the match page.

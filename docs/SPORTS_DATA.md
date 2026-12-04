# Sports data: API-Football request plan (75,000 requests/day)

BetProStar imports fixtures, pre-match odds, live odds, live scores and results from
[API-Football v3](https://www.api-football.com/documentation-v3). A separate **worker** process
(`node dist/worker.js`, compose service `worker`) does all calls; the website never calls
API-Football directly.

## Quota and reset

- Plan: **75,000 requests per day** (`API_FOOTBALL_DAILY_LIMIT=75000`).
- The counter resets at **00:00 UTC = 02:00 CAT (Harare)** (`API_FOOTBALL_RESET_UTC_HOUR=0`).
- Unused requests expire at the reset, so **the whole 75,000 is used**: nothing is held back
  (`API_FOOTBALL_RESERVE=0`). The worker never goes over the limit.
- Requests are spaced to stay under **450 per minute** (`API_FOOTBALL_MAX_PER_MINUTE`).

## One request = as much data as possible

Every job uses API-Football's bulk endpoints; nothing is fetched match-by-match.

| Job | Endpoint | What one request returns |
|---|---|---|
| Live odds | `GET /odds/live` | **All** in-play matches with their odds, score and minute |
| Live scores | `GET /fixtures?live=all` | **All** in-play matches (score, minute, status) |
| Fixtures | `GET /fixtures?date=YYYY-MM-DD` | **All** matches of that day, every league |
| Results | `GET /fixtures?ids=1-2-…-20` | 20 matches (the API maximum per request) |
| Pre-match odds | `GET /odds?date=…&page=n` | Every bookmaker; 10 matches per page (fixed by API-Football). Each market comes whole from one bookmaker: Bet365 (`API_FOOTBALL_BOOKMAKER`, default 8) when it has it, otherwise the bookmaker with the most markets |

## The daily plan: all 75,000 requests

| Job | How often | Requests per run | Requests per day | Daily share |
|---|---|---|---|---|
| Live odds | every **3 s** | 1 | 86,400 s ÷ 3 = **28,800** | 29,000 |
| Live scores | every **5 s** | 1 | 86,400 ÷ 5 = **17,280** | 17,500 |
| Results + settlement | every **30 s** | 0–3 (20 matches each) | ≈ **2,880–4,000** | 4,000 |
| Odds today + tomorrow | every **8 min** | ≈ 80 pages (≈ 400 matches/day × 2 days ÷ 10) | 80 × 180 = **14,400** | 15,000 |
| Odds days 2–7 | every **50 min** | ≈ 240 pages (6 days × ≈ 40 pages) | 240 × 28.8 = **6,912** | 7,500 |
| Fixtures (8 days) | every **10 min** | 8 | 8 × 144 = **1,152** | 2,000 |
| **Total** | | | **≈ 71,400–72,500** | **75,000** |

The shares add up to exactly 75,000. The gap between the normal schedule (≈ 72,000) and 75,000 is
**not left to expire**: every minute the worker compares the requests left before 02:00 CAT with what
the normal schedule will still use, and spends any spare on **faster live odds (60%) and live scores
(40%)**, down to one request per second. Simulated results:

| Day | Requests used | Without boosting |
|---|---|---|
| Normal day (all jobs) | **74,904 of 75,000** | ≈ 72,000 |
| Very quiet day (no pre-match odds at all) | **≈ 71,800** | ≈ 46,000 |

On busy days (more odds pages, more live matches) there is no spare, the normal intervals apply,
and the daily shares keep the total under 75,000.

## How the budget is enforced

Each job has a daily share. Before every request the worker checks that the job is within its share
**for this point of the quota day** (plus a small burst allowance); at 08:00 CAT (25% of the day since
the 02:00 reset), for example, live odds may have used ~7,250 + 580 requests. A busy morning can
therefore never eat the evening's live-betting budget.

If a job is at its own limit but **the system as a whole is behind schedule** (other jobs used less
than planned, e.g. few live matches), it may borrow that spare capacity. Unused requests are shared
out during the day instead of expiring at 02:00 CAT. The day's total can never exceed 75,000, using
API-Football's own `x-ratelimit-requests-remaining` counter as the final check. After a restart the
worker reloads today's usage from the `sync_runs` table.

The admin dashboard shows requests used today per job, each job's share, last success and the
time of the next reset, with a "Sync now" button per job.

## Live betting safety

- Live prices older than **20 s** (`LIVE_ODDS_MAX_AGE_SECONDS`) are treated as suspended: the site
  shows "Odds suspended" and bets are refused.
- Selections the bookmaker suspends, and whole matches API-Football marks `blocked`/`stopped`, are
  closed immediately.
- Every live bet waits **5 s** (`LIVE_BET_DELAY_SECONDS`) and is re-checked; if the price moved or
  the market closed in the meantime the bet is refused and the player sees the new price.
- Markets settle on the 90-minute score (extra time and penalties do not count).

## Tuning

All intervals are environment variables (`SYNC_LIVE_ODDS_SECONDS`, `SYNC_LIVE_SCORES_SECONDS`,
`SYNC_RESULTS_SECONDS`, `SYNC_ODDS_NEAR_MINUTES`, `SYNC_ODDS_FAR_MINUTES`,
`SYNC_FIXTURES_MINUTES`, `API_FOOTBALL_DAYS_AHEAD`). To import only some leagues, set
`API_FOOTBALL_LEAGUES` to their ids (e.g. `39,140,135,78,61,2,3`); this also reduces odds pages.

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
  highest scoring half. Half-time markets wait for the official half-time score; if it never arrives, the stake
  is returned.
- **Settled by staff** ("More markets" on the match page): every other bet, such as corners, cards, goal scorers
  and first to score. They are stored as `af_<API-Football bet id>` with API-Football's own names. After the
  match, they appear in the admin panel under **Settle markets** (with a count in the menu) when tickets are
  waiting on them. Staff check the official match information, mark every option Won, Lost or Void (or "Void
  whole market"), and the tickets are settled at once. A result can be entered only once, and is recorded in the
  audit log. If no result is entered within 72 hours of kick-off (`NO_RESULT_VOID_HOURS`), the selection is void
  and the stake returned. These markets are pre-match only (they close at kick-off) and tickets with them can't
  be cashed out.

Players can search markets and switch between sections on the match page.

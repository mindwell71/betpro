# Sports data: API-Football request plan (75,000 requests/day)

BetPro imports fixtures, pre-match odds, live odds, live scores and results from
[API-Football v3](https://www.api-football.com/documentation-v3). A separate **worker** process
(`node dist/worker.js`, compose service `worker`) does all calls; the website never calls
API-Football directly.

## Quota and reset

- Plan: **75,000 requests per day** (`API_FOOTBALL_DAILY_LIMIT=75000`).
- The counter resets at **00:00 UTC = 02:00 CAT (Harare)** (`API_FOOTBALL_RESET_UTC_HOUR=0`).
- The worker never uses the last **1,000** requests of the day (`API_FOOTBALL_RESERVE`).
- Requests are spaced to stay under **450 per minute** (`API_FOOTBALL_MAX_PER_MINUTE`).

## One request = as much data as possible

Every job uses API-Football's bulk endpoints; nothing is fetched match-by-match.

| Job | Endpoint | What one request returns |
|---|---|---|
| Live odds | `GET /odds/live` | **All** in-play matches with their odds, score and minute |
| Live scores | `GET /fixtures?live=all` | **All** in-play matches (score, minute, status) |
| Fixtures | `GET /fixtures?date=YYYY-MM-DD` | **All** matches of that day, every league |
| Results | `GET /fixtures?ids=1-2-…-20` | 20 matches (the API maximum per request) |
| Pre-match odds | `GET /odds?date=…&bookmaker=8&page=n` | 10 matches per page (fixed by API-Football) |

## The daily plan

| Job | How often | Requests per run | Requests per day | Daily share (cap) |
|---|---|---|---|---|
| Live odds | every **5 s** | 1 | 86,400 s ÷ 5 = **17,280** | 18,000 |
| Live scores | every **10 s** | 1 | 86,400 ÷ 10 = **8,640** | 9,000 |
| Results + settlement | every **60 s** | 0–3 (20 matches each) | ≈ **1,440–2,000** | 2,500 |
| Odds today + tomorrow | every **30 min** | ≈ 80 pages (≈ 400 matches/day × 2 days ÷ 10) | 80 × 48 = **3,840** | 7,000 |
| Odds days 2–7 | every **3 h** | ≈ 240 pages (6 days × ≈ 40 pages) | 240 × 8 = **1,920** | 3,000 |
| Fixtures (8 days) | every **30 min** | 8 | 8 × 48 = **384** | 1,000 |
| **Total** | | | **≈ 33,500–34,100** | **40,500** |

That uses **about 45%** of the plan, keeping **~34,500 requests (46%) free** for busy weekends (more
odds pages), staff "Sync now" clicks, and future features (match centre with statistics, line-ups,
standings, more sports).

The page counts depend on how many matches have odds each day; the caps ("daily share") are
what the worker enforces.

## How the budget is enforced

Each job has a daily share. Before every request the worker checks that the job has not used more
than its share **for this point of the quota day** (plus a small burst allowance). At 08:00 CAT
(25% of the day since the 02:00 reset), for example, live odds may have used at most ~4,500 + 360
requests. A busy morning can therefore never eat the evening's live-betting budget. If the whole
day's remaining quota (as reported by API-Football in `x-ratelimit-requests-remaining`) drops to
the reserve, every job pauses until 02:00 CAT. After a restart the worker reloads today's usage
from the `sync_runs` table.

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

# BetProStar

> **Installing on your server?** Follow [docs/INSTALL.md](docs/INSTALL.md): 4 simple stages, one install command.

A modern, mobile-first international sports betting platform.

| Part | Tech |
| --- | --- |
| `apps/web` | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| `apps/api` | NestJS 11 on Fastify, TypeScript, Zod validation |
| `apps/admin` | Back office (Next.js), served at yourdomain.com/admin |
| `packages/db` | PostgreSQL 16 + Drizzle ORM (schema, migrations, seed) |
| `packages/shared` | Zod contracts and odds maths shared by web and API |
| Tooling | pnpm workspaces, Turborepo, Vitest, Playwright, Docker, Nginx |

## Status — Phase 0 (foundations) + homepage UI

Done:
- Monorepo, strict TypeScript, shared API contracts
- Database schema for sports, competitions, teams, events, markets and selections (with provider IDs ready for a real data feed)
- REST API: `GET /api/health`, `GET /api/v1/sports`, `GET /api/v1/competitions`, `GET /api/v1/matches`
- Mobile-first site: header, side menu, sport chips, banner, Top matches carousel, Live/Top/Leagues/Upcoming/Countries tabs, sport pages, live page, bottom navigation, bet slip (single + multiple, potential return), desktop 3-column layout
- Security basics: Helmet headers, rate limiting, CORS allow-list, validated env and query params, non-root containers
- Tests: unit, API integration (real PostgreSQL) and browser end-to-end (mobile + desktop)
- Docker production stack and Nginx config for the VPS
- **Back office** (`apps/admin`): secure sign-in (scrypt-hashed passwords, expiring sessions, lockout after 5 wrong
  passwords, httpOnly cookies), roles (owner / admin / viewer), dashboard, matches (choose Top matches, suspend
  markets), sports and leagues (show/hide, order), audit log of every action, change password

- **Player accounts**: register and log in with phone number + password; a 6-digit SMS code verifies the number
  (SMSPoP for Zimbabwe, Africa's Talking, Beem Africa or Twilio), forgot-password by SMS, lockout after 5 wrong passwords, admin Players page

- **Wallet**: double-entry ledger in US cents, balances never negative, idempotent movements; staff record cash
  deposits and corrections (audited) until online payments are connected
- **Betting engine**: pre-match and **live** singles/accumulators (1X2, total goals 2.5, both teams to score), odds
  re-checked at placement, live bet delay, stake/payout limits, automatic settlement from official results,
  staff void with refund; My bets; agent commission paid from real deposits and tickets
- **Sports data**: API-Football fixtures, odds, live odds, live scores and results via a background worker,
  paced to a 75,000 requests/day budget that resets at 02:00 CAT ([docs/SPORTS_DATA.md](docs/SPORTS_DATA.md))

Not yet built (later phases): online deposits/withdrawals (mobile money, cards), bonuses, casino, reports.
**No fixtures or odds are invented.** Until API_FOOTBALL_KEY is set the site shows clear "no matches yet" states.

## Run locally (Windows, macOS or Linux)

Requirements: Node.js 22, pnpm 10 (`corepack enable`), Docker Desktop.

```bash
pnpm install
cp .env.example .env            # on Windows PowerShell: copy .env.example .env
docker compose up -d db         # PostgreSQL on localhost:5432 (creates betpro_dev + betpro_test)
pnpm build                      # builds shared packages, API and web
pnpm db:migrate                 # needs DATABASE_URL from .env in your shell (see note)
pnpm db:seed                    # inserts the list of sports
pnpm dev                        # web :3000, admin :3001, API :4000
pnpm admin:create you@example.com owner   # prints a temporary admin password (needs DATABASE_URL)
```

Note: `pnpm dev` reads `.env` automatically for the API. For `db:migrate` / `db:seed`, export the variables first
(Linux/macOS: `set -a; . ./.env; set +a`; PowerShell: `$env:DATABASE_URL="postgres://betpro:betpro@localhost:5432/betpro_dev"`).

## Tests

```bash
pnpm typecheck
pnpm test          # unit + API integration tests (uses TEST_DATABASE_URL)
pnpm build && pnpm test:e2e   # browser tests on mobile + desktop against a production build
```

## Database changes

Edit `packages/db/src/schema.ts`, then `pnpm db:generate` to create a migration and commit it.

## Deploy

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the Contabo Ubuntu 24.04 guide.

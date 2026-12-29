# Aviator, standalone

The Aviator crash game as its own service, to connect to any other system. It holds
**no player money**: balances stay in your system (the "host"), and the game asks it to
take stakes and pay wins over a signed HTTP API.

```text
 Your system (host)                            Aviator
 ------------------                            -------
 1. player opens the game  --- signed --->  POST /host/v1/sessions/  -> one-time launch URL
 2. page embeds the URL in an <iframe>
 3. your wallet endpoints  <--- signed ---  balance / debit / credit / rollback
 4. nightly reconciliation --- signed --->  GET /host/v1/transactions/
```

**To connect a system, read [INTEGRATION.md](INTEGRATION.md).** You build four endpoints
and make one call.

## Try it (play money, about five minutes)

Needs Docker with Compose. From this folder:

```bash
cat > .env <<EOF
AVIATOR_PUBLIC_URL=http://localhost:8090
AVIATOR_HOST_WALLET_URL=http://demo-host:9100/wallet
AVIATOR_HOST_ORIGINS=http://localhost:9100
AVIATOR_HOST_SECRET=$(openssl rand -hex 32)
DJANGO_SECRET_KEY=$(openssl rand -hex 32)
REALTIME_SECRET=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 32)
EOF
```

```bash
docker compose --profile demo up -d --build
```

Open <http://localhost:9100>: a stand-in host page with the game embedded. Set
`MOCK_CHAOS=0.4` in `.env` to have 40% of its wallet answers lost and watch balances
still come out right.

## Run it for real

1. Copy `.env.example` to `.env` and fill it in.
2. Point your TLS proxy (Nginx Proxy Manager, for example) at port 8090, with WebSocket
   support on. HTTPS is required: the browser fairness check doesn't work without it.
   If the proxy is on another machine or in a container, set `AVIATOR_BIND`.
3. `docker compose up -d --build`
4. Create an operator login, then set limits, the house edge and the game's name at
   `/django-admin/`:

```bash
docker compose exec api python manage.py createsuperuser
```

5. Run `examples/check_host.py` against your staging wallet endpoints.

## What runs

| Service | Job |
|---|---|
| `web` | Nginx: the game page, and the only published port |
| `api` | Django REST API: bets, cash-outs, host API, admin |
| `rounds` | Drives every round. One is active; extra copies stand by |
| `dispatcher` | Sends wins and refunds to the host until it confirms them |
| `realtime` | Erlang/Cowboy WebSocket fan-out |
| `db` | PostgreSQL 16. Back it up: it is the record of what the host is owed |

If you put PgBouncer in front of PostgreSQL, use session pooling: `rounds` holds an
advisory lock on its connection.

## What was ported, and what wasn't

Ported from `backend/apps/jet` and the player site: the crash maths (same seeds give the
same results), two bet slots, auto bet, auto cash-out, max-win cash-out, live bets,
history, browser fairness check, chat with moderation, big-win notices, sound.

Left out on purpose:

- **Free bets, rain, free spins and bonus bets.** They depend on BetBlits' wallets and
  promotions. Promotional money belongs in the host's own bonus system.
- **Simulated players and their chat.** They show invented bets and wins to people
  betting real money.
- **House edge rotation and schedules.** One edge, set in the admin, used from the next
  round and published with each round.
- **The custom admin screens.** Django admin replaces them.

The plane artwork (`frontend/src/assets/plane.png`) comes from a purchased game package.
Check that its licence covers each system you deploy this to. Without the file, the game
draws its own plane.

## Develop

```bash
cd backend && python manage.py test
```

Needs the variables in `.env.example` plus `DATABASE_URL` (PostgreSQL). For the page,
`npm install && npm run dev` in `frontend/` uses a stack running on port 8090.

The licence terms and operator responsibilities in the repository's `NOTICE.md` apply
here too. "Aviator" is used as a brand by another game supplier, so check you may use the
name in your market, or change it in the admin.

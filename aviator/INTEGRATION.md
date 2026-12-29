# Connecting a system to Aviator

Your system is the **host**. It keeps the players and their money. You need to:

1. [Sign and verify requests](#1-signatures)
2. [Launch the game](#2-launch-the-game) with one call
3. [Build four wallet endpoints](#3-wallet-endpoints-you-build)
4. [Reconcile](#4-reconcile-and-monitor) every day

`examples/mock_host.py` is a small working host. `examples/check_host.py` tests yours.

## 1. Signatures

Every request, in both directions, carries:

```text
X-Aviator-Timestamp: 1767000000
X-Aviator-Signature: hex(HMAC-SHA256(AVIATOR_HOST_SECRET, "<timestamp>.<METHOD>.<path>." + raw body))
```

`<path>` includes the query string if there is one. It is the path as sent, so a proxy
that rewrites paths breaks the signature. On requests you receive, recompute it over the
**raw bytes** of the body, compare in constant time, and refuse (401) a timestamp more
than 300 seconds from now.

```python
def sign(secret: str, timestamp: str, method: str, path: str, body: bytes) -> str:
    message = f'{timestamp}.{method}.{path}.'.encode() + body
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()
```

Keep the secret on your server. Always use HTTPS.

## 2. Launch the game

From your **server**, when a logged-in player opens the game:

```text
POST https://aviator.example.com/host/v1/sessions/
{"player_id": "42", "username": "tendai"}

201 {"launch_url": "https://aviator.example.com/#code=...", "expires_in": 60}
```

`player_id` is your own ID for the player (up to 64 characters). Other players only see
the username masked, as `t***i`. The URL works once, within 60 seconds, so request a new
one each time. Put it in a frame:

```html
<iframe src="LAUNCH_URL" allow="autoplay; fullscreen" style="width:100%;height:100dvh;border:0"></iframe>
```

Only origins listed in `AVIATOR_HOST_ORIGINS` can embed it. The frame posts messages to them:

```js
addEventListener('message', (e) => {
  if (e.origin !== 'https://aviator.example.com') return;
  if (e.data.type === 'aviator:balance-changed') refreshBalance();
  if (e.data.type === 'aviator:session-required') relaunchOrLogIn();
});
```

When a player logs out, or is blocked or self-excluded, end their sessions at once:

```text
POST /host/v1/sessions/revoke/   {"player_id": "42"}   ->   200 {"revoked": 1}
```

Bets already riding still settle. Check age, location and exclusion before you launch
the game, **and** answer `PLAYER_BLOCKED` to debits: the game knows none of these rules.

## 3. Wallet endpoints (you build)

The game POSTs JSON to `AVIATOR_HOST_WALLET_URL` + one of these. Amounts are decimal
strings with two places.

| Endpoint | Does | Body |
|---|---|---|
| `/balance` | Reads the balance | `player_id`, `currency` |
| `/debit` | Takes a stake | `transaction_id`, `player_id`, `amount`, `currency`, `round_id`, `bet_id` |
| `/credit` | Pays a win (stake included) | the same, plus `debit_transaction_id` |
| `/rollback` | Returns a stake | the same, plus `debit_transaction_id` |

**Success** is exactly HTTP 200 with `{"status": "ok", "balance": "90.00"}`.

**Refusing a debit** is a 4xx with one of these codes, and means you moved nothing:

```text
402 {"code": "INSUFFICIENT_FUNDS"}     403 {"code": "PLAYER_BLOCKED"}     403 {"code": "LIMIT_REACHED"}
```

**Anything else** (a timeout, a 5xx, another code) means "unknown". The game cancels the
bet and sends a rollback, in case you did take the money.

### Rules that protect the money

1. **`transaction_id` is an idempotency key.** Store it under a unique constraint, in the
   same database transaction as the balance change. If it comes again, move nothing and
   answer success with the current balance.
2. **A rollback may arrive for a debit you never saw, or before it.** Remember the
   `debit_transaction_id`, move nothing, answer success. If that debit arrives later,
   refuse it (409).
3. **A rollback returns what its debit took, once.**
4. **Never refuse a credit or rollback**, even for a blocked player or a closed session:
   it is money already owed. The game repeats it, waiting up to 5 minutes between
   attempts, until you confirm.
5. **Answer within 4 seconds** (`AVIATOR_HOST_TIMEOUT`), and aim for under 200 ms: betting
   is open for only a few seconds.

A bet gets one debit, then at most one credit **or** one rollback. A losing bet gets
neither.

### Test them

With a test player who has at least 2.00:

```bash
AVIATOR_HOST_SECRET=... python3 examples/check_host.py https://staging.example.com/aviator/wallet TEST_PLAYER_ID USD
```

## 4. Reconcile and monitor

```text
GET /host/v1/transactions/?after=0&limit=1000    also: player_id=, status=
```

Every debit, credit and rollback, oldest first, with its bet. Pass `next_after` back as
`after` until `results` is empty. Compare by `transaction_id`:

| Status here | In your ledger |
|---|---|
| `done` | Must exist, same amount |
| `declined` | Must not exist |
| `voided` (debits) | May exist. If it does, its rollback must have returned it |
| `pending` | On its way. Compare again later |

```text
GET /host/v1/stats/?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z
200 {"rounds": 4100, "bets": 9000, "stake": "18000.00", "payout": "17460.00", "ggr": "540.00", ...}

GET /host/v1/status/
200 {"enabled": true, "running": true, "round_id": 4100, "wallet": {"pending": 0, "stuck": 0, "oldest_seconds": 0}}
```

Alert when `running` is false, or `wallet.stuck` is above 0: that is money owed to players
which your endpoints have refused at least 8 times.

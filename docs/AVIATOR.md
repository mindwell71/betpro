# Our own Aviator game

`aviator/` is a crash game we run ourselves (Python/Django, an Erlang live feed, its own
PostgreSQL and the game page). It keeps **no money**: every stake, win and refund is a
signed call to BetProStar's wallet (`/api/aviator/wallet/...`), recorded in the casino
ledger like the HZURA games. So it shows in Casino figures, each player's casino bets,
VIP levels, daily streaks and anti-fraud.

## Turn it on (once)

1. At your domain company, add an A record: host `aviator`, value = the server's IP.
2. On the server:

```bash
sudo bash /opt/betprostar/scripts/setup-aviator.sh aviator.betprostar.com
```

It makes the keys (in `.env.production`), gives the game HTTPS at its own address, and
starts six containers (`aviator-db`, `aviator-api`, `aviator-rounds`, `aviator-dispatcher`,
`aviator-realtime`, `aviator-web`). `scripts/update.sh` keeps them updated afterwards.

## Control it

Admin → **Aviator (our game)**: open/closed, the house edge, minimum and maximum bet,
most one bet can win, highest multiplier, total stakes per round, betting time, chat, and
the name players see. Also: whether rounds are running, profit for 24 hours and 7 days,
and wins or refunds still being delivered.

The house edge applies from the next round, and each round publishes the edge it used
(players can check rounds are fair in the game).

## Where players find it

First in Casino → Crash & flying games (next to Aviator Studio's Aviator), and on the
Aviator page. It opens full screen like the other casino games.

Its buttons show the game's own plane (`apps/web/public/aviator/plane.png`, a copy of
`aviator/frontend/src/assets/plane.png`): in the top row of the home page and on its Casino card.

| Home page, top row | Casino, Crash & flying games |
|---|---|
| ![Our Aviator first in the top row](screenshots/own-aviator-home.png) | ![Our Aviator card](screenshots/own-aviator-casino.png) |

## Sounds

- When the plane passes **2.00x**, a short sweet tune plays.
- When a player **cashes out** before the plane flies away, a voice says **"You win!"**
  (once a round; the phone's or computer's voice; `sounds/you-win.mp3` replaces it).
- When the plane flies away while the player **still had a bet in the air** (and cashed out
  none that round), a voice says **"You lose!"**
  (`sounds/you-lose.mp3` replaces it).
- **While the plane flies**, a sweet music-box tune plays (written for this game, nothing to
  license); it speeds up a little as the multiplier climbs, and the background music goes
  quiet meanwhile. A licensed song in `sounds/flying.mp3` replaces it.

The game makes its own sounds. To use your own, put licensed `.mp3` files in
`aviator/frontend/src/assets/sounds/` (`music.mp3`, `flying.mp3`, `takeoff.mp3`,
`flew-away.mp3`, `cashout.mp3`, `bet.mp3`, `sweet.mp3`,
`you-win.mp3`, `you-lose.mp3`) and update.

## Checks

- The game's own tests: `cd aviator/backend && python manage.py test`
- Our wallet against the game's rules: `AVIATOR_HOST_SECRET=... python3 aviator/examples/check_host.py https://betprostar.com/api/aviator/wallet <player id> USD`

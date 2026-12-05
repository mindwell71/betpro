# Deploying BetProStar to a Contabo VPS (Ubuntu 24.04)

> **Beginners: use [INSTALL.md](INSTALL.md)**, a 4-stage guide where one script (`scripts/install.sh`) does all of
> the steps below for you. This page explains what happens underneath, for reference.

The production stack runs in Docker (`db`, a one-shot `migrate` job, `api`, `web`).
Nginx on the host handles HTTPS and forwards traffic to the containers, which only listen on `127.0.0.1`.

```
Internet ──443──▶ Nginx (host, Let's Encrypt) ──▶ web    127.0.0.1:3000 (Next.js, yourdomain.com)
                                             ├─▶ api    127.0.0.1:4000 (/api/…, admin routes blocked)
                                             └─▶ admin  127.0.0.1:3001 (yourdomain.com/admin)
                                                  └─▶ PostgreSQL (Docker network only, never exposed)
```

Do every step in Termius, connected to the VPS.

## 1. First login and a non-root user

```bash
ssh root@YOUR_SERVER_IP
adduser betpro
usermod -aG sudo betpro
rsync --archive --chown=betpro:betpro ~/.ssh /home/betpro   # copies your SSH key
```

Log out and connect again as `betpro`. Once key login works, disable password and root login:
in `/etc/ssh/sshd_config` set `PermitRootLogin no` and `PasswordAuthentication no`, then `sudo systemctl restart ssh`.

## 2. Firewall and updates

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y ufw fail2ban unattended-upgrades
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full' || { sudo ufw allow 80; sudo ufw allow 443; }
sudo ufw enable
```

Docker publishes ports past UFW, which is why the compose file binds every port to `127.0.0.1` only.

## 3. Install Docker and Nginx

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker betpro      # log out and back in afterwards
sudo apt install -y nginx certbot python3-certbot-nginx git
```

## 4. Get the code

> ⚠️ **Advanced, manual steps.** If you are a beginner, don't type these: the one-line command in
> [INSTALL.md](INSTALL.md) (Stage 3) or [COMMANDS.md](COMMANDS.md) does all of it for you, including creating
> `.env.production` with strong passwords.

```bash
cd ~
git clone https://github.com/mindwell71/betpro.git
cd betpro
cp .env.production.example .env.production
nano .env.production        # set DOMAIN, POSTGRES_PASSWORD and AUTH_SECRET
chmod 600 .env.production
```

The keys for SMS, push notifications and API-Football are **not** put in this file: you enter them in the admin
panel after the first start (step 9). `AUTH_SECRET` also encrypts those keys, so never change it once they are saved.

`ALLOWED_PHONE_COUNTRIES` is empty, so players from every country can register. The API limits codes per number
(5/hour) and per network, but bots can still try to trigger SMS to expensive foreign numbers ("SMS pumping"):
set a monthly spending cap and turn on your provider's fraud/geo protection (Twilio: *Messaging → Settings → Geo
permissions*; Africa's Talking: keep a modest prepaid balance). To restrict countries later, list them, e.g.
`ALLOWED_PHONE_COUNTRIES=KE,UG,TZ`. Never commit `.env.production`.

## 5. Point your domain at the server

At your domain registrar, create `A` records for `yourdomain.com` and `www.yourdomain.com` → your VPS IP. The back office is served at `https://yourdomain.com/admin`.

## 6. Start the stack

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.production ps
curl http://127.0.0.1:4000/api/health      # {"status":"ok","db":"up",...}
```

The first build takes a few minutes. `migrate` should show `Exited (0)`, `worker` should be `Up`, and the other services `healthy`.

The worker starts importing matches and odds as soon as the API-Football key is saved in the admin panel (see
[SPORTS_DATA.md](SPORTS_DATA.md) for the 75,000-requests/day plan). Check progress on the admin dashboard
or with `docker compose -f docker-compose.prod.yml --env-file .env.production logs -f worker`.

## 7. Nginx and HTTPS

```bash
sudo cp infra/nginx/betpro.conf /etc/nginx/sites-available/betpro
sudo sed -i 's/betpro.example.com/yourdomain.com/g' /etc/nginx/sites-available/betpro
sudo ln -s /etc/nginx/sites-available/betpro /etc/nginx/sites-enabled/betpro
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com --redirect
```

Certbot renews automatically. Once HTTPS works, uncomment the `Strict-Transport-Security` line and reload Nginx.

## 8. Create your admin account

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production exec api node dist/cli/create-admin.js you@example.com owner
```

It prints a temporary password once. Open `https://yourdomain.com/admin`, sign in, and change it under **My account**.
Run the same command again to reset a forgotten password; it also unlocks the account.
Roles: `owner` (everything), `admin` (day-to-day changes), `viewer` (read-only).

## 9. Enter your keys in the admin panel

Sign in with your **owner** account and open **Keys & integrations**:

1. **API-Football**: paste your key from dashboard.api-football.com and press **Save**, then **Test connection**.
   It shows your plan and today's request count. Matches appear within a few minutes.
2. **SMS** (needed before players can register): for Zimbabwe choose **SMSPoP** (smspop.co.zw; Econet 077/078/079 and
   NetOne 071/072; enter the API token from *API Tokens* and your approved sender ID; sends are limited to 10 a minute
   per account and 5 codes per number in 10 minutes), or **Africa's Talking** (good coverage in Africa: create an
   account, top up SMS credit, *Settings → API Key*), **Beem Africa** (beem.africa: for Zimbabwe numbers ask Beem to
   enable **Multicountry SMS** and enter the username, password and your approved sender ID; or use the local SMS API
   key and secret from *SMS → API Setup*) or **Twilio**, fill in its fields, **Save**, then send a test SMS to your own
   phone. Request an approved sender ID if you want messages to show "BetProStar".
3. **Push notifications**: enter a contact (`mailto:you@yourdomain.com`), press **Generate keys**, then **Save**.
   Push needs HTTPS (step 7). On iPhone (iOS 16.4+), players must first add BetProStar to the Home Screen.

Keys are stored encrypted and never shown again (only their last 4 characters). Changes apply within 15 seconds,
with no restart. Only the owner can change them; every change is in the audit log (without the key itself).
Replacing the push keys turns notifications off on every device until players turn them on again.

For extra safety, restrict the admin site to your own IP address: edit the `allow` / `deny` lines in the
admin block of `/etc/nginx/sites-available/betpro`, then `sudo nginx -t && sudo systemctl reload nginx`.

### Optional: a neutral domain for agent links

Agent links use a random code (`/r/K7QM2XP9`) with no agent name. By default they start with your main domain.
To keep the link itself free of anything betting-related, buy a neutral domain (for example `affiliation.com`, if
you own it). At the company where you bought it, add two `A` records pointing to the VPS IP address: one for the
domain and one for `www.` the domain. Wait 10–60 minutes, then run:

```bash
sudo bash /opt/betprostar/scripts/setup-link-domain.sh affiliation.com
```

The script sets up the web server and HTTPS for that domain, checks that it forwards correctly, and only then switches
agent links to `https://affiliation.com/r/CODE`. Opening such a link goes straight to `betprostar.com`, which counts
the click and remembers the agent. If the domain does not point to the server yet, nothing changes and the script says
what to do. To go back to the main domain: `sudo bash /opt/betprostar/scripts/setup-link-domain.sh off`.

## Scheduled jobs (built in, no crontab needed)

The `worker` container runs every background job on its own timer, like cron jobs. API-Football is
called only from 02:00 to midnight Zimbabwe time, and the whole daily allowance (75,000) is used:
nothing is held back, since unused requests expire at the reset (see [SPORTS_DATA.md](SPORTS_DATA.md)):

| Job | How often | What it does |
| --- | --- | --- |
| Live fixtures & scores | every 30 s (only while matches are on) | Scores, minute, match status |
| Live odds | every 30 s (only while matches are live) | In-play prices from API-Football |
| Live events & statistics | every 60 s (only while matches are live) | Goals, cards, substitutions, statistics |
| Results & settlement | every 60 s | Final scores, then settles tickets |
| Ticket settlement | every 5 min | Settles anything due (also voids postponed and no-result selections) |
| Fixtures | every 15 min | Upcoming matches, today + 7 days |
| Pre-match odds | every 3 h | Next 48 hours first, then days 2–7 |
| League standings | every hour | Tables for leagues with matches this week |
| Team information | once a day | Country, founded, stadium |
| Promotions | every 10 min | Cashback, Big Friday, free-bet expiry |
| Agent competitions | every 10 min | Pays reached target levels |
| Clean-up | every 15 min | Stale and frozen matches, old matches, old logs, expired sessions |

The clean-up job:
- marks a match still "not started" 6 hours after kick-off as postponed (its selections are then voided);
- freezes a match still "live" 4 hours after kick-off: it is taken off the site and its markets close, and it comes
  back by itself if real data arrives;
- deletes finished matches older than `OLD_MATCH_DAYS` (30) that no ticket refers to.

So that nothing hangs:
- every job has a time limit, and a job never starts again while its last run is still going;
- database queries are cancelled after 20 s in the API and 60 s in the worker;
- if no job finishes for 10 minutes, the worker exits and Docker restarts it;
- a selection with no official result 72 hours after kick-off is voided ("No official result received"), so tickets
  never stay open forever.

Each job's last run is on the admin dashboard, with **Sync now** / **Run now** buttons. To watch the worker:
`docker compose -f docker-compose.prod.yml --env-file .env.production logs -f worker`.

## Updating to a new version

```bash
cd ~/betpro
git pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker image prune -f
```

Migrations run automatically before the API starts.

## Backups

Run a daily database dump. Open the crontab with `crontab -e` and add:

```
15 3 * * * cd /home/betpro/betpro && docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db pg_dump -U betpro betpro | gzip > /home/betpro/backups/betpro-$(date +\%F).sql.gz && find /home/betpro/backups -mtime +14 -delete
```

(`mkdir -p ~/backups` first.) Chat pictures are in the `betpro_chat_images` Docker volume; back them up weekly too:

```
30 3 * * 0 docker run --rm -v betpro_chat_images:/data -v /home/betpro/backups:/backup alpine tar czf /backup/chat-images-$(date +\%F).tgz -C /data .
```

Copy backups off the server as well, for example with Contabo Object Storage.

## Useful commands

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production logs -f api web   # live logs
docker compose -f docker-compose.prod.yml --env-file .env.production restart web
docker compose -f docker-compose.prod.yml --env-file .env.production exec db psql -U betpro betpro
```

## Before taking real money

Accounts, wallet, payments and KYC come in later phases. Do not open the site to real deposits until those phases
are finished and tested, and you hold a gambling licence for every country you accept players from.

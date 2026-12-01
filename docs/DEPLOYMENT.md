# Deploying BetPro to a Contabo VPS (Ubuntu 24.04)

The production stack runs in Docker (`db`, a one-shot `migrate` job, `api`, `web`).
Nginx on the host handles HTTPS and forwards traffic to the containers, which only listen on `127.0.0.1`.

```
Internet ──443──▶ Nginx (host, Let's Encrypt) ──▶ web    127.0.0.1:3000 (Next.js, yourdomain.com)
                                             ├─▶ api    127.0.0.1:4000 (/api/…, admin routes blocked)
                                             └─▶ admin  127.0.0.1:3001 (admin.yourdomain.com)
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

```bash
cd ~
git clone https://github.com/mindwell71/betpro.git
cd betpro
cp .env.production.example .env.production
nano .env.production        # set DOMAIN, POSTGRES_PASSWORD, AUTH_SECRET and your SMS provider keys (see below)
chmod 600 .env.production
```

### SMS provider (needed for sign-up codes)

Players register and log in with their phone number; the API texts them a 6-digit code. The API refuses to start
in production without a real SMS provider. Choose one and put its keys in `.env.production`:

- **Africa's Talking** (good coverage in Africa): create an account at africastalking.com, top up SMS credit, go to
  *Settings → API Key*, then set `SMS_PROVIDER=africastalking`, `AT_USERNAME` (your app username) and `AT_API_KEY`.
  Request an approved sender ID if you want messages to show "BetPro" and set `AT_SENDER_ID`.
- **Twilio** (worldwide): set `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM`.

`ALLOWED_PHONE_COUNTRIES` is empty, so players from every country can register. The API limits codes per number
(5/hour) and per network, but bots can still try to trigger SMS to expensive foreign numbers ("SMS pumping"):
set a monthly spending cap and turn on your provider's fraud/geo protection (Twilio: *Messaging → Settings → Geo
permissions*; Africa's Talking: keep a modest prepaid balance). To restrict countries later, list them, e.g.
`ALLOWED_PHONE_COUNTRIES=KE,UG,TZ`. Never commit `.env.production`.

## 5. Point your domain at the server

At your domain registrar, create `A` records for `yourdomain.com`, `www.yourdomain.com` and `admin.yourdomain.com` → your VPS IP.

## 6. Start the stack

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.production ps
curl http://127.0.0.1:4000/api/health      # {"status":"ok","db":"up",...}
```

The first build takes a few minutes. `migrate` should show `Exited (0)`, `worker` should be `Up`, and the other services `healthy`.

The worker starts importing matches and odds as soon as `API_FOOTBALL_KEY` is set (see
[SPORTS_DATA.md](SPORTS_DATA.md) for the 75,000-requests/day plan). Check progress on the admin dashboard
or with `docker compose -f docker-compose.prod.yml --env-file .env.production logs -f worker`.

## 7. Nginx and HTTPS

```bash
sudo cp infra/nginx/betpro.conf /etc/nginx/sites-available/betpro
sudo sed -i 's/betpro.example.com/yourdomain.com/g' /etc/nginx/sites-available/betpro
sudo ln -s /etc/nginx/sites-available/betpro /etc/nginx/sites-enabled/betpro
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com -d admin.yourdomain.com --redirect
```

Certbot renews automatically. Once HTTPS works, uncomment the `Strict-Transport-Security` line and reload Nginx.

## 8. Create your admin account

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production exec api node dist/cli/create-admin.js you@example.com owner
```

It prints a temporary password once. Open `https://admin.yourdomain.com`, sign in, and change it under **My account**.
Run the same command again to reset a forgotten password; it also unlocks the account.
Roles: `owner` (everything), `admin` (day-to-day changes), `viewer` (read-only).

### Push notifications (installed app)

Players can install BetPro on their home screen (Android, iPhone, desktop) and get notifications for wins, deposits,
bonuses, chat messages and your announcements (admin → **Notifications**). This needs a key pair, created once:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production exec api node dist/cli/push-keys.js
```

Copy the three printed lines into `.env.production` (set `VAPID_SUBJECT` to your own email or site), then restart:
`docker compose -f docker-compose.prod.yml --env-file .env.production up -d`. Keep the keys: new keys stop notifications
on every device that already allowed them. Push needs HTTPS (step 7). On iPhone (iOS 16.4+), players must first add
BetPro to the Home Screen and open it from there before they can turn notifications on; this is an Apple rule.

For extra safety, restrict the admin site to your own IP address: edit the `allow` / `deny` lines in the
admin block of `/etc/nginx/sites-available/betpro`, then `sudo nginx -t && sudo systemctl reload nginx`.

### Optional: a neutral domain for agent links

Agent links use a random code (`/r/K7QM2XP9`) with no agent name. By default they start with your main domain.
To keep the link itself free of anything betting-related, register a neutral domain (e.g. `join-now.co`), point
its DNS `A` record at the VPS, set `REFERRAL_LINK_BASE=https://join-now.co` in `.env.production`, uncomment the
link-domain block at the end of `/etc/nginx/sites-available/betpro`, then:

```bash
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d join-now.co
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
```

That domain only answers `/r/...` links and forwards visitors to the main site.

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

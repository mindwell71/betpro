# BetProStar: every command, in order

Paste each command in **Termius** and press **Enter**. To paste: long-press (phone) or right-click (computer).
Replace `you@example.com` with your own email.

## Part A: first install (do these once)

**Step 1 — Connect** (not a command): Termius → **New Host** → Address = your VPS IP, Username = `root`,
Password = your root password → Save → tap it.

**Step 2 — Check your domain points to the VPS** (should print your VPS IP; if not, wait 30 minutes):

```bash
getent hosts betprostar.com
```

**Step 3 — Install BetProStar** (asks your domain and email, then takes 15–25 minutes):

```bash
apt-get update && apt-get install -y git && git clone https://github.com/mindwell71/betpro.git /opt/betprostar && sudo bash /opt/betprostar/scripts/install.sh
```

Write down the **temporary password** shown at the end. Then open **https://betprostar.com/admin**.

**Step 4 — Only if it said "HTTPS is not on yet"** (wait 30 minutes first):

```bash
sudo bash /opt/betprostar/scripts/install.sh
```

**Step 5 — Change the VPS root password** (recommended; type the new one twice, nothing shows while typing):

```bash
passwd
```

## Part B: everyday commands (when you need them)

**Update to the newest version:**

```bash
sudo bash /opt/betprostar/scripts/update.sh
```

**Check that everything is running** (every line should say `running` or `healthy`):

```bash
cd /opt/betprostar && docker compose -f docker-compose.prod.yml --env-file .env.production ps
```

**Quick health check** (should print `{"status":"ok"...}`):

```bash
curl -s http://127.0.0.1:4000/api/health
```

**Restart BetProStar** (if something seems stuck):

```bash
cd /opt/betprostar && docker compose -f docker-compose.prod.yml --env-file .env.production restart
```

**See the last messages from the server** (send these if you need help):

```bash
cd /opt/betprostar && docker compose -f docker-compose.prod.yml --env-file .env.production logs --tail=50 api worker
```

**Forgot your admin password** (prints a new temporary password):

```bash
cd /opt/betprostar && docker compose -f docker-compose.prod.yml --env-file .env.production exec api node dist/cli/create-admin.js you@example.com owner
```

**See your nightly backups:**

```bash
ls -lh /root/betprostar-backups
```

**Restart the whole VPS** (wait 2 minutes, then reconnect; BetProStar starts by itself):

```bash
reboot
```

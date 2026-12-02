#!/usr/bin/env bash
# BetProStar one-step installer for a fresh Ubuntu 24.04 server (Contabo VPS).
#
#   sudo bash scripts/install.sh
#
# It asks for your domain and email, then does everything else:
# security updates, firewall, Docker, the website, HTTPS, your owner account and daily backups.
# Safe to run again: it keeps your passwords and secrets and only does what is still missing.

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$APP_DIR/.env.production"
COMPOSE=(docker compose -f "$APP_DIR/docker-compose.prod.yml" --env-file "$ENV_FILE")
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

green() { printf '\n\033[1;32m%s\033[0m\n' "$*"; }
yellow() { printf '\033[1;33m%s\033[0m\n' "$*"; }
red() { printf '\033[1;31m%s\033[0m\n' "$*"; }
step() { green "==> $*"; }

if [[ $EUID -ne 0 ]]; then
  red "Please run it with sudo:   sudo bash $APP_DIR/scripts/install.sh"
  exit 1
fi
if ! grep -q 'Ubuntu' /etc/os-release; then
  yellow "This script is made for Ubuntu 24.04. Continuing anyway..."
fi
cd "$APP_DIR"

# ------------------------------------------------------------------ questions
green "BetProStar installer"
current_domain=""
current_email=""
if [[ -f "$ENV_FILE" ]]; then
  current_domain="$(grep -E '^DOMAIN=' "$ENV_FILE" | cut -d= -f2- || true)"
  current_email="$(grep -E '^INSTALL_EMAIL=' "$ENV_FILE" | cut -d= -f2- || true)"
fi
[[ "$current_domain" == "betpro.example.com" ]] && current_domain=""

read -r -p "Your website domain, without www (e.g. betprostar.com) [${current_domain}]: " DOMAIN </dev/tty
DOMAIN="${DOMAIN:-$current_domain}"
DOMAIN="$(echo "$DOMAIN" | tr 'A-Z' 'a-z' | sed -e 's#^https\?://##' -e 's#^www\.##' -e 's#/.*##')"
if [[ ! "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]]; then
  red "That doesn't look like a domain (example: betprostar.com). Run the script again."
  exit 1
fi
read -r -p "Your email (for the admin login and HTTPS certificate) [${current_email}]: " EMAIL </dev/tty
EMAIL="${EMAIL:-$current_email}"
if [[ ! "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]; then
  red "That doesn't look like an email address. Run the script again."
  exit 1
fi

# ------------------------------------------------------------------ 1. updates & security
step "1/7  Updating Ubuntu and installing what BetProStar needs (a few minutes)"
apt-get update -y
apt-get upgrade -y
apt-get install -y ufw fail2ban unattended-upgrades nginx certbot python3-certbot-nginx git curl openssl dnsutils cron

# Building the website needs memory: VPS images (e.g. Contabo) come without swap, so add 4 GB on smaller servers.
if ! swapon --show | grep -q . ; then
  mem_mb="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
  free_gb="$(df -BG --output=avail / | tail -n1 | tr -dc '0-9')"
  if (( mem_mb < 8000 && free_gb >= 10 )); then
    echo "Adding 4 GB of swap (this server has ${mem_mb} MB of memory)"
    # Never stop the installer over swap: some servers don't allow it.
    if { fallocate -l 4G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=4096 status=none; } \
      && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
      grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    else
      rm -f /swapfile
      yellow "  Could not add swap on this server; continuing without it."
    fi
  fi
fi

step "2/7  Turning on the firewall (only SSH, HTTP and HTTPS are open)"
ufw allow OpenSSH >/dev/null
ufw allow 'Nginx Full' >/dev/null
ufw --force enable >/dev/null
systemctl enable --now fail2ban >/dev/null 2>&1 || true

# ------------------------------------------------------------------ 2. docker
step "3/7  Installing Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker >/dev/null
if [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != "root" ]]; then usermod -aG docker "$SUDO_USER" || true; fi

# ------------------------------------------------------------------ 3. settings file
step "4/7  Writing the settings file (passwords are generated for you)"
rand() { openssl rand -base64 48 | tr -d '/+=\n' | cut -c1-"$1"; }
if [[ ! -f "$ENV_FILE" ]]; then
  cp "$APP_DIR/.env.production.example" "$ENV_FILE"
fi
set_var() { # set_var NAME VALUE  (adds or replaces a line)
  if grep -qE "^$1=" "$ENV_FILE"; then sed -i "s#^$1=.*#$1=$2#" "$ENV_FILE"; else echo "$1=$2" >> "$ENV_FILE"; fi
}
set_var DOMAIN "$DOMAIN"
set_var INSTALL_EMAIL "$EMAIL"
# Secrets are created once and NEVER changed afterwards (AUTH_SECRET also protects saved keys).
if grep -qE '^POSTGRES_PASSWORD=(change-me.*)?$' "$ENV_FILE"; then set_var POSTGRES_PASSWORD "$(rand 32)"; fi
if grep -qE '^AUTH_SECRET=(change-me.*)?$' "$ENV_FILE"; then set_var AUTH_SECRET "$(rand 48)"; fi
chmod 600 "$ENV_FILE"

# ------------------------------------------------------------------ 4. start
step "5/7  Building and starting BetProStar (the first time takes 5-15 minutes)"
"${COMPOSE[@]}" up -d --build
echo -n "Waiting for BetProStar to be ready"
for _ in $(seq 1 90); do
  if curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1; then echo " ready!"; break; fi
  echo -n "."; sleep 5
done
if ! curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1; then
  red "BetProStar did not start. These are the last log lines:"
  "${COMPOSE[@]}" logs --tail=40 api migrate || true
  red "Copy the lines above and send them for help, then run this script again."
  exit 1
fi

# ------------------------------------------------------------------ 5. nginx + https
step "6/7  Connecting your domain and turning on HTTPS"
SERVER_IP="$(curl -4 -fsS --max-time 10 https://api.ipify.org || hostname -I 2>/dev/null | awk '{print $1}' || true)"
https_ok=yes
bash "$APP_DIR/scripts/setup-nginx.sh" "$DOMAIN" "$EMAIL" || https_ok=no

# ------------------------------------------------------------------ 6. owner account + backups
step "7/7  Creating your owner account and daily backups"
ADMIN_MARK="$APP_DIR/.owner-created"
ADMIN_OUTPUT=""
if [[ ! -f "$ADMIN_MARK" ]]; then
  ADMIN_OUTPUT="$("${COMPOSE[@]}" exec -T api node dist/cli/create-admin.js "$EMAIL" owner)"
  date > "$ADMIN_MARK"
fi

BACKUP_DIR=/root/betprostar-backups
mkdir -p "$BACKUP_DIR"
cat > /etc/cron.d/betprostar-backup <<CRON
# BetProStar daily database backup (03:15) and weekly chat pictures (Sunday 03:30); 14 days kept.
15 3 * * * root cd $APP_DIR && docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db pg_dump -U betpro betpro | gzip > $BACKUP_DIR/db-\$(date +\%F).sql.gz && find $BACKUP_DIR -name 'db-*' -mtime +14 -delete
30 3 * * 0 root docker run --rm -v betpro_chat_images:/data -v $BACKUP_DIR:/backup alpine tar czf /backup/chat-images-\$(date +\%F).tgz -C /data . && find $BACKUP_DIR -name 'chat-images-*' -mtime +30 -delete
CRON
chmod 644 /etc/cron.d/betprostar-backup

# ------------------------------------------------------------------ done
green "BetProStar is installed!"
if [[ "$https_ok" == yes ]]; then
  echo "  Website:      https://$DOMAIN"
  echo "  Admin panel:  https://$DOMAIN/admin"
else
  yellow "  HTTPS is not on yet because your domain does not point to this server."
  yellow "  At your domain company, add A records for $DOMAIN and www.$DOMAIN -> $SERVER_IP"
  yellow "  Wait 10-60 minutes, then run this script again:   sudo bash $APP_DIR/scripts/install.sh"
fi
if [[ -n "$ADMIN_OUTPUT" ]]; then
  echo
  echo "$ADMIN_OUTPUT"
  yellow "  WRITE THIS PASSWORD DOWN NOW. It is shown only once."
fi
echo
echo "  Next: sign in to the admin panel and open 'Keys & integrations' to add your"
echo "  API-Football key, your SMS provider and push notifications."
echo "  Backups are saved every night in $BACKUP_DIR"
echo "  To update later:   sudo bash $APP_DIR/scripts/update.sh"

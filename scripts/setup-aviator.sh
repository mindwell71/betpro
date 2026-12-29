#!/usr/bin/env bash
# Starts BetProStar's own Aviator game (the aviator/ folder) on its own web address.
#
#   sudo bash scripts/setup-aviator.sh aviator.betprostar.com
#
# Before running: at the company where you bought your domain, add an A record
#   Host: aviator     Value: this server's IP address
# The game needs HTTPS and its own address; players open it inside BetProStar pages.
# Safe to run again: keys already made are kept.

set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$APP_DIR/.env.production"
NGINX_SITE=/etc/nginx/sites-available/betpro-aviator
yellow() { printf '\033[1;33m%s\033[0m\n' "$*"; }
green() { printf '\033[1;32m%s\033[0m\n' "$*"; }

if [[ $EUID -ne 0 ]]; then echo "Please run it with sudo:   sudo bash $0 ${1:-aviator.yourdomain.com}"; exit 1; fi
[[ -f "$ENV_FILE" ]] || { echo "BetProStar is not installed here yet (no $ENV_FILE)."; exit 1; }

set_var() { # set_var NAME VALUE  (adds or replaces a line)
  if grep -qE "^$1=" "$ENV_FILE"; then sed -i "s#^$1=.*#$1=$2#" "$ENV_FILE"; else echo "$1=$2" >> "$ENV_FILE"; fi
}
keep_or_make() { # a secret: kept if already there, otherwise a new random one
  local cur
  cur="$(grep -E "^$1=" "$ENV_FILE" | cut -d= -f2- || true)"
  if [[ ${#cur} -lt 32 ]]; then set_var "$1" "$(openssl rand -hex 32)"; fi
}

GAME="$(echo "${1:?usage: setup-aviator.sh aviator.yourdomain.com}" | tr 'A-Z' 'a-z' | sed -e 's#^https\?://##' -e 's#/.*##')"
MAIN="$(grep -E '^DOMAIN=' "$ENV_FILE" | cut -d= -f2- || true)"
EMAIL="$(grep -E '^INSTALL_EMAIL=' "$ENV_FILE" | cut -d= -f2- || true)"
[[ -n "$MAIN" && -n "$EMAIL" ]] || { echo "DOMAIN or INSTALL_EMAIL is missing in $ENV_FILE. Run scripts/install.sh first."; exit 1; }
if [[ ! "$GAME" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]]; then echo "\"$1\" is not a web address like aviator.$MAIN"; exit 1; fi
if [[ "$GAME" == "$MAIN" ]]; then echo "The game needs its own address, e.g. aviator.$MAIN"; exit 1; fi

echo "==> Checking that $GAME points to this server"
SERVER_IP="$(curl -4 -fsS --max-time 10 https://api.ipify.org || hostname -I 2>/dev/null | awk '{print $1}' || true)"
ip="$(dig +short A "$GAME" | tail -n1)"
if [[ -z "$ip" || "$ip" != "$SERVER_IP" ]]; then
  yellow "  $GAME does not point to this server yet (it points to: ${ip:-nothing}, this server is $SERVER_IP)."
  yellow "At the company where you bought $MAIN, add an A record:"
  yellow "  Host: ${GAME%%.$MAIN}     Value: $SERVER_IP"
  yellow "Wait 10-60 minutes, then run this again:   sudo bash $APP_DIR/scripts/setup-aviator.sh $GAME"
  exit 2
fi

echo "==> Making the game's keys (kept if they already exist)"
keep_or_make AVIATOR_HOST_SECRET
keep_or_make AVIATOR_DJANGO_SECRET
keep_or_make AVIATOR_REALTIME_SECRET
keep_or_make AVIATOR_DB_PASSWORD
set_var AVIATOR_PUBLIC_URL "https://$GAME"
set_var AVIATOR_GAME_URL "http://aviator-api:8000"
set_var AVIATOR_DOMAIN "$GAME"

echo "==> Web server for https://$GAME"
cat > "$NGINX_SITE" <<EOF
# betprostar: our own Aviator game (docker container aviator-web on port 8090)
map \$http_upgrade \$aviator_connection_upgrade { default upgrade; '' ''; }
server {
    listen 80;
    listen [::]:80;
    server_name $GAME;
    client_max_body_size 64k;
    location / {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$aviator_connection_upgrade;
        proxy_read_timeout 120s;
    }
}
EOF
if [[ ! -s /proc/net/if_inet6 ]]; then sed -i '/listen \[::\]:/d' "$NGINX_SITE"; fi
ln -sf "$NGINX_SITE" /etc/nginx/sites-enabled/betpro-aviator
nginx -t
systemctl reload nginx
if [[ ! -d "/etc/letsencrypt/live/$GAME" ]]; then
  certbot --nginx --non-interactive --agree-tos --redirect -m "$EMAIL" --cert-name "$GAME" -d "$GAME" || {
    yellow "Could not turn on HTTPS for $GAME. Try again in a few minutes."
    exit 2
  }
else
  certbot install --nginx --cert-name "$GAME" --redirect --non-interactive
fi

echo "==> Building and starting the game (the first time takes several minutes)"
cd "$APP_DIR"
docker compose -f docker-compose.prod.yml --env-file .env.production --profile aviator up -d --build

echo -n "==> Checking"
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null "https://$GAME/" 2>/dev/null; then
    echo
    green "Done. The game is open at https://$GAME inside BetProStar (Casino > Crash & flying, and the Aviator page)."
    green "Set its house edge, limits and name in the admin panel: Aviator (our game)."
    exit 0
  fi
  echo -n "."; sleep 5
done
echo
yellow "The game did not answer yet. Last log lines:"
docker compose -f docker-compose.prod.yml --env-file .env.production --profile aviator logs --tail=30 aviator-api aviator-web || true
exit 1

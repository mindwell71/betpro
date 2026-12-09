#!/usr/bin/env bash
# Puts agent referral links on a second, neutral domain, which forwards to the main site.
#
#   sudo bash scripts/setup-link-domain.sh yourlinkdomain.com     (turn on / change)
#   sudo bash scripts/setup-link-domain.sh off                    (back to the main domain)
#
# Before running: buy the domain and, at its domain company, add an A record for
# yourlinkdomain.com pointing to this server's IP address. www.yourlinkdomain.com is optional
# (an A record to the same IP, or a CNAME to yourlinkdomain.com); agent links never use www.
# Agent links only switch once the new domain works over HTTPS, so links never break.

set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$APP_DIR/.env.production"
NGINX_SITE=/etc/nginx/sites-available/betpro-link
yellow() { printf '\033[1;33m%s\033[0m\n' "$*"; }
green() { printf '\033[1;32m%s\033[0m\n' "$*"; }

if [[ $EUID -ne 0 ]]; then echo "Please run it with sudo:   sudo bash $0 ${1:-yourlinkdomain.com}"; exit 1; fi
[[ -f "$ENV_FILE" ]] || { echo "BetProStar is not installed here yet (no $ENV_FILE)."; exit 1; }

set_var() { # set_var NAME VALUE  (adds or replaces a line)
  if grep -qE "^$1=" "$ENV_FILE"; then sed -i "s#^$1=.*#$1=$2#" "$ENV_FILE"; else echo "$1=$2" >> "$ENV_FILE"; fi
}
restart_web() {
  echo "==> Restarting the website so agents see their new link"
  (cd "$APP_DIR" && docker compose -f docker-compose.prod.yml --env-file .env.production up -d web)
}

LINK="$(echo "${1:?usage: setup-link-domain.sh DOMAIN | off}" | tr 'A-Z' 'a-z' | sed -e 's#^https\?://##' -e 's#^www\.##' -e 's#/.*##')"
MAIN="$(grep -E '^DOMAIN=' "$ENV_FILE" | cut -d= -f2- || true)"
EMAIL="$(grep -E '^INSTALL_EMAIL=' "$ENV_FILE" | cut -d= -f2- || true)"
[[ -n "$MAIN" && -n "$EMAIL" ]] || { echo "DOMAIN or INSTALL_EMAIL is missing in $ENV_FILE. Run scripts/install.sh first."; exit 1; }

if [[ "$LINK" == off ]]; then
  set_var REFERRAL_LINK_BASE ""
  set_var LINK_DOMAIN ""
  rm -f /etc/nginx/sites-enabled/betpro-link
  nginx -t && systemctl reload nginx
  restart_web
  green "Agent links use https://$MAIN again."
  exit 0
fi

if [[ ! "$LINK" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]]; then echo "\"$1\" is not a domain name."; exit 1; fi
if [[ "$LINK" == "$MAIN" ]]; then echo "That is already your main domain. Give a different domain."; exit 1; fi

# Nginx: the link domain only forwards. /r/CODE goes to the same link on the main site
# (which counts the click and remembers the agent); anything else goes to the home page.
if [[ ! -f "$NGINX_SITE" ]] || ! grep -q "server_name $LINK " "$NGINX_SITE"; then
  cat > "$NGINX_SITE" <<EOF
# betprostar link domain: forwards agent links to https://$MAIN
server {
    listen 80;
    listen [::]:80;
    server_name $LINK www.$LINK;
    location = /robots.txt { default_type text/plain; return 200 "User-agent: *\nDisallow: /\n"; }
    location ~ "^/r/([A-Za-z0-9]{3,20})/?\$" { return 302 https://$MAIN/r/\$1; }
    location / { return 302 https://$MAIN/; }
}
EOF
  if [[ ! -s /proc/net/if_inet6 ]]; then sed -i '/listen \[::\]:/d' "$NGINX_SITE"; fi
fi
ln -sf "$NGINX_SITE" /etc/nginx/sites-enabled/betpro-link
nginx -t
systemctl reload nginx

# HTTPS for the link domain.
if [[ ! -d "/etc/letsencrypt/live/$LINK" ]]; then
  SERVER_IP="$(curl -4 -fsS --max-time 10 https://api.ipify.org || hostname -I 2>/dev/null | awk '{print $1}' || true)"
  ip="$(dig +short A "$LINK" | tail -n1)"
  if [[ -z "$ip" || "$ip" != "$SERVER_IP" ]]; then
    yellow "  $LINK does not point to this server yet (it points to: ${ip:-nothing}, this server is $SERVER_IP)."
    yellow "Agent links were NOT changed. At the company where you bought $LINK, add an A record:"
    yellow "  Host: @     Value: $SERVER_IP"
    yellow "Wait 10-60 minutes, then run this again:   sudo bash $APP_DIR/scripts/setup-link-domain.sh $LINK"
    exit 2
  fi
  # www is optional: included only when it already points here (A record or CNAME).
  DOMAINS=(-d "$LINK")
  wip="$(dig +short A "www.$LINK" | tail -n1)"
  if [[ -n "$wip" && "$wip" == "$SERVER_IP" ]]; then
    DOMAINS+=(-d "www.$LINK")
  else
    yellow "  (www.$LINK does not point here, so it is left out. Agent links do not use www.)"
  fi
  certbot --nginx --non-interactive --agree-tos --redirect -m "$EMAIL" --cert-name "$LINK" "${DOMAINS[@]}" || {
    yellow "Could not turn on HTTPS for $LINK, so agent links were NOT changed. Try again in a few minutes."
    exit 2
  }
elif ! grep -q 'ssl_certificate' "$NGINX_SITE"; then
  certbot install --nginx --cert-name "$LINK" --redirect --non-interactive
fi

# Check the forwarding really works before switching the links.
if ! curl -fsS -o /dev/null --max-time 15 -w '%{redirect_url}' "https://$LINK/r/TEST1" | grep -q "^https://$MAIN/r/TEST1"; then
  yellow "https://$LINK is not forwarding to https://$MAIN yet, so agent links were NOT changed. Try again in a few minutes."
  exit 2
fi

set_var LINK_DOMAIN "$LINK"
set_var REFERRAL_LINK_BASE "https://$LINK"
restart_web
green "Done. Agent links now look like https://$LINK/r/CODE and open https://$MAIN."

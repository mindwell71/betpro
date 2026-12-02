#!/usr/bin/env bash
# Connects your domain to BetProStar (Nginx) and turns on HTTPS. Used by install.sh and update.sh.
#
#   sudo bash scripts/setup-nginx.sh yourdomain.com you@example.com
#
# The website is https://yourdomain.com and the back office https://yourdomain.com/admin.
# Exit code: 0 = HTTPS is on, 2 = HTTPS is not on yet (the domain doesn't point here), 1 = error.

set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOMAIN="${1:?usage: setup-nginx.sh DOMAIN EMAIL}"
EMAIL="${2:?usage: setup-nginx.sh DOMAIN EMAIL}"
NGINX_SITE=/etc/nginx/sites-available/betpro
yellow() { printf '\033[1;33m%s\033[0m\n' "$*"; }

# Write the site settings when they are new, still the example, or from an older version.
rewritten=no
if [[ ! -f "$NGINX_SITE" ]] || grep -q 'betpro.example.com' "$NGINX_SITE" || ! grep -q 'betprostar-nginx v2' "$NGINX_SITE"; then
  if [[ -f "$NGINX_SITE" ]]; then cp "$NGINX_SITE" "/root/betpro-nginx-before-$(date +%F-%H%M).conf"; fi
  sed "s/betpro.example.com/$DOMAIN/g" "$APP_DIR/infra/nginx/betpro.conf" > "$NGINX_SITE"
  # Servers without IPv6 can't listen on [::]: leave those lines out there.
  if [[ ! -s /proc/net/if_inet6 ]]; then sed -i '/listen \[::\]:/d' "$NGINX_SITE"; fi
  rewritten=yes
fi
ln -sf "$NGINX_SITE" /etc/nginx/sites-enabled/betpro
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

# Already have a certificate: put it back into the (re)written settings.
if [[ -d "/etc/letsencrypt/live/$DOMAIN" ]]; then
  if [[ "$rewritten" == yes ]]; then
    if ! certbot install --nginx --cert-name "$DOMAIN" --redirect --non-interactive; then
      yellow "  Could not re-install the HTTPS certificate automatically. Run: sudo certbot --nginx -d $DOMAIN -d www.$DOMAIN"
      exit 2
    fi
  fi
  exit 0
fi

# First time: check the domain points here, then get a certificate.
SERVER_IP="$(curl -4 -fsS --max-time 10 https://api.ipify.org || hostname -I 2>/dev/null | awk '{print $1}' || true)"
ok=yes
for host in "$DOMAIN" "www.$DOMAIN"; do
  ip="$(dig +short A "$host" | tail -n1)"
  if [[ -z "$ip" || "$ip" != "$SERVER_IP" ]]; then
    yellow "  $host does not point to this server yet (it points to: ${ip:-nothing}, this server is $SERVER_IP)."
    ok=no
  fi
done
[[ "$ok" == yes ]] || exit 2
certbot --nginx --non-interactive --agree-tos --redirect -m "$EMAIL" -d "$DOMAIN" -d "www.$DOMAIN" || exit 2

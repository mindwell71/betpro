#!/usr/bin/env bash
# Updates BetProStar to the newest version. Your data, settings and keys are kept.
#
#   sudo bash scripts/update.sh

set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

if [[ $EUID -ne 0 ]]; then
  echo "Please run it with sudo:   sudo bash $APP_DIR/scripts/update.sh"
  exit 1
fi

echo "==> Saving a backup first"
mkdir -p /root/betprostar-backups
docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db pg_dump -U betpro betpro | gzip > "/root/betprostar-backups/db-before-update-$(date +%F-%H%M).sql.gz"

echo "==> Downloading the newest version"
git pull --ff-only

echo "==> Rebuilding and restarting (a few minutes; the site stays up until the new version is ready)"
# Our own Aviator game too, once scripts/setup-aviator.sh has set it up.
# A leftover one-shot migrate container (from an interrupted run) would block "up" with a name conflict.
docker ps -aq --filter name=betpro-migrate | xargs -r docker rm -f >/dev/null 2>&1 || true
PROFILES=()
if grep -qE '^AVIATOR_PUBLIC_URL=https://' .env.production; then PROFILES=(--profile aviator); fi
docker compose -f docker-compose.prod.yml --env-file .env.production "${PROFILES[@]}" up -d --build
docker image prune -f >/dev/null

# Web server settings from a newer version (e.g. the back office moved to /admin).
DOMAIN="$(grep -E '^DOMAIN=' .env.production | cut -d= -f2- || true)"
INSTALL_EMAIL="$(grep -E '^INSTALL_EMAIL=' .env.production | cut -d= -f2- || true)"
if [[ -n "$DOMAIN" && -n "$INSTALL_EMAIL" && -f /etc/nginx/sites-available/betpro ]] && ! grep -q 'betprostar-nginx v2' /etc/nginx/sites-available/betpro; then
  echo "==> Updating the web server settings (admin panel is now at https://$DOMAIN/admin)"
  bash scripts/setup-nginx.sh "$DOMAIN" "$INSTALL_EMAIL" || echo "   HTTPS needs attention: run   sudo bash $APP_DIR/scripts/install.sh"
fi

# Compression for the page-update data (less mobile data): changes only the gzip lines of the site
# settings, so HTTPS settings are untouched; the old file is put back if nginx rejects the change.
SITE=/etc/nginx/sites-available/betpro
if [[ -f "$SITE" ]] && ! grep -q 'text/x-component' "$SITE"; then
  echo "==> Turning on compression for page updates (uses less data)"
  cp "$SITE" "/root/betpro-nginx-before-gzip-$(date +%F-%H%M).conf"
  cp "$SITE" /tmp/betpro-site.bak
  sed -i -e '/^\s*gzip_types /d' -e '/^\s*gzip_proxied /d' -e '/^\s*gzip_vary /d' -e '/^\s*gzip_comp_level /d' -e '/^\s*gzip_min_length /d' "$SITE"
  sed -i 's#^\(\s*\)gzip on;#\1gzip on;\n\1gzip_types text/plain text/css text/xml text/x-component application/json application/javascript application/manifest+json application/xml image/svg+xml;\n\1gzip_proxied any;\n\1gzip_vary on;\n\1gzip_comp_level 6;\n\1gzip_min_length 512;#' "$SITE"
  if nginx -t 2>/dev/null; then systemctl reload nginx; else cp /tmp/betpro-site.bak "$SITE"; echo "   (kept the previous web server settings)"; fi
fi

# Job application documents: allow up to 6 MB (phone photos), like chat pictures.
if [[ -f "$SITE" ]] && grep -q 'location = /chat/upload {' "$SITE" && ! grep -q 'location = /careers/upload' "$SITE"; then
  echo "==> Allowing job application documents up to 5 MB"
  cp "$SITE" /tmp/betpro-site.bak
  sed -i 's#^\(\s*\)location = /chat/upload {#\1location = /careers/upload {\n\1    client_max_body_size 6m;\n\1    proxy_pass http://betpro_web;\n\1    proxy_http_version 1.1;\n\1    proxy_set_header Host $host;\n\1    proxy_set_header X-Real-IP $remote_addr;\n\1    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n\1    proxy_set_header X-Forwarded-Proto $scheme;\n\1    proxy_set_header Connection "";\n\1}\n\n\1location = /chat/upload {#' "$SITE"
  if nginx -t 2>/dev/null; then systemctl reload nginx; else cp /tmp/betpro-site.bak "$SITE"; echo "   (kept the previous web server settings)"; fi
fi

# Agent link domain (set with scripts/setup-link-domain.sh): keep its web server settings in place.
LINK_DOMAIN="$(grep -E '^LINK_DOMAIN=' .env.production | cut -d= -f2- || true)"
if [[ -n "$LINK_DOMAIN" && ! -e /etc/nginx/sites-enabled/betpro-link ]]; then
  bash scripts/setup-link-domain.sh "$LINK_DOMAIN" || true
fi

echo -n "==> Checking"
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1; then echo " BetProStar is up to date and running."; exit 0; fi
  echo -n "."; sleep 5
done
echo
echo "BetProStar did not come back. Last log lines:"
docker compose -f docker-compose.prod.yml --env-file .env.production logs --tail=40 api migrate || true
exit 1

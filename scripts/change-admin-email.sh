#!/usr/bin/env bash
# Change the admin (owner) login email on the live server, keeping the same password and history.
#
#   sudo bash /opt/betprostar/scripts/change-admin-email.sh new@example.com [old@example.com]
#
# Also uses the new email for the HTTPS certificate notices.
set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$APP_DIR/.env.production"
NEW="${1:-}"
OLD="${2:-}"
if [[ ! "$NEW" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]; then
  echo "Usage: sudo bash $APP_DIR/scripts/change-admin-email.sh new@example.com [old@example.com]" >&2
  exit 1
fi
cd "$APP_DIR"
COMPOSE=(docker compose -f docker-compose.prod.yml --env-file .env.production)
"${COMPOSE[@]}" exec -T api node dist/cli/change-admin-email.js "$NEW" ${OLD:+"$OLD"}
if [[ -f "$ENV_FILE" ]] && grep -q '^INSTALL_EMAIL=' "$ENV_FILE"; then
  sed -i "s|^INSTALL_EMAIL=.*|INSTALL_EMAIL=$NEW|" "$ENV_FILE"
fi

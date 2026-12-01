#!/usr/bin/env bash
# Updates BetProStar to the newest version. Your data, settings and keys are kept.
#
#   sudo bash scripts/update.sh

set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

if [[ $EUID -ne 0 ]]; then
  echo "Please run it with sudo:   sudo bash scripts/update.sh"
  exit 1
fi

echo "==> Saving a backup first"
mkdir -p /root/betprostar-backups
docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db pg_dump -U betpro betpro | gzip > "/root/betprostar-backups/db-before-update-$(date +%F-%H%M).sql.gz"

echo "==> Downloading the newest version"
git pull --ff-only

echo "==> Rebuilding and restarting (a few minutes; the site stays up until the new version is ready)"
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker image prune -f >/dev/null

echo -n "==> Checking"
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1; then echo " BetProStar is up to date and running."; exit 0; fi
  echo -n "."; sleep 5
done
echo
echo "BetProStar did not come back. Last log lines:"
docker compose -f docker-compose.prod.yml --env-file .env.production logs --tail=40 api migrate || true
exit 1

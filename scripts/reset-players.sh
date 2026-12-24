#!/usr/bin/env bash
# Deletes ALL players and everything they did (bets, wallets, deposits, withdrawals, bonuses,
# free bets, casino play, agents, chats, notifications, job applications, audit log), so the
# site can go live clean. A full backup is saved first.
#
# Kept: admin logins, betting settings, API keys, sports/leagues/matches/odds, promotions and
# their rules, Zoom/Virtual leagues, partner packages, business finance (capital, expenses and
# partners, unlinked from player accounts).
#
#   sudo bash scripts/reset-players.sh

set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

if [[ $EUID -ne 0 ]]; then
  echo "Please run it with sudo:   sudo bash $APP_DIR/scripts/reset-players.sh"
  exit 1
fi

DC=(docker compose -f docker-compose.prod.yml --env-file .env.production)
psql_q() { "${DC[@]}" exec -T db psql -U betpro betpro -Atc "$1"; }

echo "This will permanently delete, from the live database:"
echo "  players:            $(psql_q 'select count(*) from users')"
echo "  bet tickets:        $(psql_q 'select count(*) from tickets')"
echo "  deposits:           $(psql_q 'select count(*) from payments')"
echo "  withdrawals:        $(psql_q 'select count(*) from withdrawals')"
echo "  agents:             $(psql_q 'select count(*) from agents')"
echo "  chat messages:      $(psql_q 'select count(*) from chat_messages')"
echo "  job applications:   $(psql_q 'select count(*) from job_applications')"
echo "  plus all wallet balances, bonuses, free bets, casino play, notifications and the audit log."
echo
echo "Kept: admin logins, settings, keys, matches and odds, promotions, business finance."
echo
read -r -p 'Type  DELETE ALL PLAYERS  to continue (anything else cancels): ' answer
if [[ "$answer" != "DELETE ALL PLAYERS" ]]; then
  echo "Cancelled. Nothing was deleted."
  exit 1
fi

echo "==> Saving a full backup first"
mkdir -p /root/betprostar-backups
BACKUP="/root/betprostar-backups/db-before-reset-$(date +%F-%H%M).sql.gz"
"${DC[@]}" exec -T db pg_dump -U betpro betpro | gzip > "$BACKUP"
if [[ ! -s "$BACKUP" ]]; then
  echo "The backup failed, so nothing was deleted."
  exit 1
fi
echo "   Backup: $BACKUP"

echo "==> Deleting players and their records"
"${DC[@]}" exec -T db psql -v ON_ERROR_STOP=1 -q -U betpro betpro < scripts/reset-players.sql

echo "==> Deleting uploaded chat pictures and job documents"
"${DC[@]}" exec -T api sh -c 'rm -rf /data/chat-images/* /data/job-files/* 2>/dev/null || true'

echo "==> Restarting the site"
"${DC[@]}" restart api worker web >/dev/null

echo
echo "Done. Players now: $(psql_q 'select count(*) from users')"
echo "If you ever need the old data back, the backup is: $BACKUP"

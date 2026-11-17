#!/usr/bin/env bash
# Backs up the bot server's state (Attendee DB + secrets + .env). Recordings live in Supabase Storage
# (or ./data/s3 with STORAGE=local — back that folder up with your normal file backup).
# cron: 0 2 * * * /opt/wmt-bot/attendee/deploy/backup.sh /mnt/backup
set -euo pipefail
cd "$(dirname "$0")"
DEST="${1:?usage: backup.sh <folder>}"; TS=$(date +%Y%m%d-%H%M); mkdir -p "$DEST"
docker compose exec -T postgres pg_dump -U attendee attendee | gzip > "$DEST/wmt-bot-db-$TS.sql.gz"
tar -czf "$DEST/wmt-bot-config-$TS.tgz" .env secrets
chmod 600 "$DEST"/wmt-bot-*-"$TS".*
find "$DEST" -name 'wmt-bot-*' -mtime +14 -delete
echo "✓ backup → $DEST"

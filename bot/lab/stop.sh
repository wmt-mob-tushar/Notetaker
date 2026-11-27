#!/usr/bin/env bash
# Stop the bot engine. Data (postgres/redis volumes, lab/data/minio) is kept.
set -uo pipefail
LAB="$(cd "$(dirname "$0")" && pwd)"
docker compose -p attendee-lab -f "$LAB/docker-compose.lab.yaml" down
echo "[stop] done"

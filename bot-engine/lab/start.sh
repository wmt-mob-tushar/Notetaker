#!/usr/bin/env bash
# Start the WMT Notetaker bot engine (Attendee, local Docker). Idempotent; safe to re-run.
# Containers restart on their own after a reboot; run this after a fresh clone or a rebuild.
set -euo pipefail
LAB="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$LAB")"
DC=(docker compose -p attendee-lab -f "$LAB/docker-compose.lab.yaml")
cd "$LAB"
mkdir -p data/minio recordings

# --- one-time secrets (never printed) ---
if [[ ! -s minio.env ]]; then
  umask 077
  printf 'MINIO_ROOT_USER=attendeelab\nMINIO_ROOT_PASSWORD=%s\n' "$(openssl rand -hex 20)" > minio.env
fi
if ! grep -q '^DJANGO_SECRET_KEY=' "$ROOT/.env" 2>/dev/null; then
  umask 077
  MU=$(sed -n 's/^MINIO_ROOT_USER=//p' minio.env); MP=$(sed -n 's/^MINIO_ROOT_PASSWORD=//p' minio.env)
  {
    echo "CREDENTIALS_ENCRYPTION_KEY=$(openssl rand -base64 32 | tr '+/' '-_')"
    echo "DJANGO_SECRET_KEY=$(openssl rand -hex 40)"
    echo "AWS_RECORDING_STORAGE_BUCKET_NAME=attendee-recordings"
    echo "AWS_ACCESS_KEY_ID=$MU"
    echo "AWS_SECRET_ACCESS_KEY=$MP"
    echo "AWS_DEFAULT_REGION=us-east-1"
  } > "$ROOT/.env"
fi

# --- image (first build takes ~10 min) ---
if ! docker image inspect attendee-lab:latest >/dev/null 2>&1; then
  echo "[start] building attendee-lab image..."
  "${DC[@]}" build attendee-app-local
fi

echo "[start] starting containers..."
"${DC[@]}" up -d

echo -n "[start] waiting for postgres"
until "${DC[@]}" exec -T postgres pg_isready -U attendee_development_user -q 2>/dev/null; do echo -n .; sleep 1; done; echo

echo "[start] migrate"
"${DC[@]}" exec -T attendee-app-local python manage.py migrate --noinput | tail -n 2
echo "[start] bootstrap (bucket, user, project, api key)"
"${DC[@]}" exec -T attendee-app-local python manage.py shell -c "exec(open('lab/bootstrap.py').read())"
# workers may have started before migrations finished
"${DC[@]}" restart attendee-worker-local attendee-scheduler-local >/dev/null

echo -n "[start] waiting for Attendee API on 127.0.0.1:5120"
until curl -fs -o /dev/null http://127.0.0.1:5120/ 2>/dev/null || curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5120/ 2>/dev/null | grep -qE '^(2|3|4)'; do echo -n .; sleep 1; done; echo

echo "[start] bot engine ready -> Attendee API http://127.0.0.1:5120/api/v1 (key: bot-engine/lab/.api_key)"

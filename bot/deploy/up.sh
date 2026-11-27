#!/usr/bin/env bash
# Install AND update the bot server. Safe to re-run.
#   ./up.sh            → API on API_BIND:API_PORT (put your own proxy / tunnel in front)
#   ./up.sh --https    → also starts caddy: https://API_DOMAIN/api/v1 with an automatic certificate
set -euo pipefail
cd "$(dirname "$0")"
command -v docker >/dev/null || { echo "✗ install Docker Engine: https://docs.docker.com/engine/install/"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "✗ install the Docker Compose v2 plugin"; exit 1; }

umask 077
if [[ ! -f .env ]]; then cp .env.example .env; echo "• created deploy/.env — set API_DOMAIN and storage, then re-run ./up.sh"; exit 0; fi
gen() { grep -q "^$1=$" .env && sed -i "s|^$1=$|$1=$2|" .env || true; }
gen DJANGO_SECRET_KEY "$(openssl rand -hex 40)"
gen CREDENTIALS_ENCRYPTION_KEY "$(openssl rand -base64 32 | tr '+/' '-_')"
gen POSTGRES_PASSWORD "$(openssl rand -hex 24)"
set -a; source .env; set +a
if [[ "${STORAGE:-supabase}" == local ]]; then
  gen S3_ACCESS_KEY "wmt$(openssl rand -hex 6)"; gen S3_SECRET_KEY "$(openssl rand -hex 24)"
  set -a; source .env; set +a
  export COMPOSE_PROFILES="local-s3${COMPOSE_PROFILES:+,$COMPOSE_PROFILES}"
fi
[[ -n "${S3_ACCESS_KEY:-}" && -n "${S3_SECRET_KEY:-}" && "${S3_ENDPOINT:-}" != *"<"* ]] || { echo "✗ set S3_ENDPOINT / S3_ACCESS_KEY / S3_SECRET_KEY in deploy/.env"; exit 1; }
[[ "${1:-}" == --https ]] && export COMPOSE_PROFILES="https${COMPOSE_PROFILES:+,$COMPOSE_PROFILES}"
grep -q "wmt-fill-style" ../bots/google_meet_bot_adapter/google_meet_chromedriver_payload.js \
  || echo "! WMT patches missing in this Attendee copy (caption band / mirrored logo will come back)"
mkdir -p secrets "${DATA_DIR:-./data}"/{postgres,redis,s3,caddy}
umask 022

echo "• build (first time ≈ 10–15 min, image ≈ 6 GB)"
docker compose build attendee-app
echo "• database"
docker compose up -d postgres redis $([[ "${STORAGE:-supabase}" == local ]] && echo s3)
until docker compose exec -T postgres pg_isready -U attendee -q 2>/dev/null; do sleep 1; done
docker compose run --rm --no-deps -T attendee-app python manage.py migrate --noinput | tail -n 2
echo "• bot engine"
docker compose up -d
for _ in $(seq 1 60); do docker compose exec -T attendee-app python -c "import urllib.request as u;u.urlopen('http://127.0.0.1:8000/api/v1/bots')" 2>&1 | grep -q "401\|403\|HTTP Error" && break; sleep 2; done
docker compose exec -T -u 0 attendee-app python manage.py shell -c "exec(open('/wmt/bootstrap.py').read())"
docker compose exec -T -u 0 attendee-app chown -R "$(id -u):$(id -g)" /run/wmt
docker compose ps --format 'table {{.Service}}\t{{.Status}}'
echo "✓ bot API: ${API_BIND:-127.0.0.1}:${API_PORT:-8000}/api/v1$([[ "${1:-}" == --https ]] && echo "  and  https://$API_DOMAIN/api/v1")"
echo "  API key: deploy/secrets/attendee_api_key   webhook secret: deploy/secrets/webhook_secret"

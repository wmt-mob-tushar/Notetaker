#!/usr/bin/env bash
# Shared helpers for the start_*.sh launchers. Sourced, not run directly.
# Projects: apps/web (website), apps/linux, apps/windows (desktop apps), server/ (API + DB + pipeline), bot/ (meeting bot).
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
URL="http://127.0.0.1:${PORT:-4545}"

need() { command -v "$1" >/dev/null 2>&1 || { echo "✗ $1 is required: $2"; exit 1; }; }

# BOT_URL from the environment, server/.env or ~/WMT-Notetaker/.env (same order the server uses).
bot_url() {
  local v="${BOT_URL:-${ATTENDEE_URL:-}}" f
  for f in server/.env .env ~/WMT-Notetaker/.env; do
    [ -n "$v" ] && break
    [ -f "$f" ] && v=$(sed -n 's/^[[:space:]]*\(BOT_URL\|ATTENDEE_URL\)[[:space:]]*=[[:space:]]*//p' "$f" | tr -d "\"'" | head -1)
  done
  echo "${v:-http://127.0.0.1:5120}"
}
bot_is_local() { [[ "$(bot_url)" =~ ^https?://(127\.0\.0\.1|localhost)(:[0-9]+)?/?$ ]]; }

prepare() {
  need bun "curl -fsSL https://bun.sh/install | bash"
  bot_is_local && need docker "https://docs.docker.com/engine/install/"
  mkdir -p ~/WMT-Notetaker
  [ -d node_modules ] || { echo "• installing root dependencies"; bun install --silent; }
  if [ ! -f apps/web/dist/index.html ]; then
    echo "• building web app"
    (cd apps/web && bun install --silent && bun run build >/dev/null)
  fi
  [ -d server/transcriber/.venv ] || [ -d ~/WMT-Notetaker/transcriber-venv ] || echo "! transcriber not set up yet — run: bun run setup"
}

# Starts the local bot stack only when the server uses the local bot; a shared bot server runs on its own host.
start_bot_engine() {
  if ! bot_is_local; then
    echo "• using the bot at $(bot_url)"
  elif curl -s -o /dev/null http://127.0.0.1:5120/; then
    echo "• bot engine already running"
  else
    echo "• starting bot engine (Docker)"
    bash bot/lab/start.sh
  fi
}

wait_for_core() {
  for _ in $(seq 1 60); do curl -s -o /dev/null "$URL" && return 0; sleep 1; done
  return 1
}

core_running() { curl -s -o /dev/null "$URL"; }

# Free the port: `./start_server.sh --restart` stops whatever is serving it, then starts fresh.
stop_core() {
  local pid
  pid=$(ss -ltnp 2>/dev/null | grep ":${PORT:-4545} " | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1)
  [ -n "$pid" ] && kill "$pid" && sleep 1 && echo "• stopped old server (pid $pid)"
}

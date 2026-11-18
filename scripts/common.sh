#!/usr/bin/env bash
# Shared helpers for the start_*.sh launchers. Sourced, not run directly.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
URL="http://127.0.0.1:${PORT:-4545}"

need() { command -v "$1" >/dev/null 2>&1 || { echo "✗ $1 is required: $2"; exit 1; }; }

prepare() {
  need bun "curl -fsSL https://bun.sh/install | bash"
  need docker "https://docs.docker.com/engine/install/"
  mkdir -p ~/WMT-Notetaker
  [ -d node_modules ] || { echo "• installing root dependencies"; bun install --silent; }
  if [ ! -f dashboard/dist/index.html ]; then
    echo "• building dashboard"
    (cd dashboard && bun install --silent && bun run build >/dev/null)
  fi
  [ -d transcriber/.venv ] || [ -d ~/WMT-Notetaker/transcriber-venv ] || echo "! transcriber not set up yet — run: bun run setup"
}

start_bot_engine() {
  if curl -s -o /dev/null http://127.0.0.1:5120/; then
    echo "• bot engine already running"
  else
    echo "• starting bot engine (Docker)"
    bash bot-engine/lab/start.sh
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

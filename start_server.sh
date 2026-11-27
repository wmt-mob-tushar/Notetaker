#!/usr/bin/env bash
# Headless: the server (server/: API + web app) in the foreground, plus the local bot when the server uses it. Ctrl+C stops the server.
# Use --restart to replace a server that is already running.
source "$(dirname "$0")/scripts/common.sh"
prepare
start_bot_engine
[ "${1:-}" = "--restart" ] && stop_core
if core_running; then
  echo "✓ WMT Notetaker is already running → $URL   (use ./start_server.sh --restart to replace it)"
  exit 0
fi
echo "✓ WMT Notetaker server → $URL"
exec bun server/src/server.ts

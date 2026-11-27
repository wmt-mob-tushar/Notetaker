#!/usr/bin/env bash
# The server (+ local bot when used), then opens the web app (apps/web, served by the server) in your default browser.
# Use --restart to replace a server that is already running.
source "$(dirname "$0")/scripts/common.sh"
prepare
start_bot_engine
[ "${1:-}" = "--restart" ] && stop_core
open_browser() { (xdg-open "$URL" || open "$URL") >/dev/null 2>&1 || true; }
if core_running; then
  echo "✓ WMT Notetaker is already running → $URL"
  open_browser
  exit 0
fi
bun server/src/server.ts &
CORE=$!
trap 'kill $CORE 2>/dev/null' EXIT INT TERM
if wait_for_core; then
  echo "✓ WMT Notetaker → $URL"
  open_browser
else
  echo "✗ server did not start; check the output above"
fi
wait $CORE

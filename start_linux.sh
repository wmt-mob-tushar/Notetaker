#!/usr/bin/env bash
# Bot engine + desktop app (tray + dashboard window; it starts the core itself).
# While it runs: press R to restart everything (bot engine, core, rebuilds the dashboard), Q or Ctrl+C to quit.
source "$(dirname "$0")/scripts/common.sh"
prepare
start_bot_engine
[ -d desktop/node_modules ] || (cd desktop && bun install --silent)

APP=
stop_app() {
  [ -n "$APP" ] && kill -- -"$APP" 2>/dev/null   # whole process group: electron + its helpers
  pkill -f "desktop/node_modules/electron" 2>/dev/null
  stop_core
  APP=
}
start_app() {
  echo "• rebuilding dashboard"; (cd dashboard && bun run build >/dev/null 2>&1)
  (cd desktop && setsid bun run start) &
  APP=$!
  echo "✓ WMT Notetaker running — press R to restart, Q to quit"
}
trap 'stop_app; exit 0' INT TERM

start_app
while true; do
  if read -rsn1 -t 1 key; then
    case "$key" in
      r|R) echo "↻ restarting (app + bot engine)..."; stop_app; bash bot-engine/lab/start.sh; start_app ;;
      q|Q) stop_app; exit 0 ;;
    esac
  fi
  kill -0 "$APP" 2>/dev/null || { echo "app closed"; stop_core; exit 0; }   # window was closed
done

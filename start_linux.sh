#!/usr/bin/env bash
# Linux desktop app (apps/linux) + the local bot when the server uses it. The app starts the local server itself.
# While it runs: press R to restart everything (bot engine, server, rebuilds the web app), Q or Ctrl+C to quit.
source "$(dirname "$0")/scripts/common.sh"
prepare
start_bot_engine
[ -d apps/linux/node_modules ] || (cd apps/linux && bun install --silent)

APP=
stop_app() {
  [ -n "$APP" ] && kill -- -"$APP" 2>/dev/null   # whole process group: electron + its helpers
  pkill -f "apps/linux/node_modules/electron" 2>/dev/null
  stop_core
  APP=
}
start_app() {
  echo "• rebuilding web app"; (cd apps/web && bun run build >/dev/null 2>&1)
  (cd apps/linux && setsid bun run start) &
  APP=$!
  echo "✓ Cadence (Linux) running — press R to restart, Q to quit"
}
trap 'stop_app; exit 0' INT TERM

start_app
while true; do
  if read -rsn1 -t 1 key; then
    case "$key" in
      r|R) echo "↻ restarting (app + server + bot engine)..."; stop_app; bot_is_local && bash bot/lab/start.sh; start_app ;;
      q|Q) stop_app; exit 0 ;;
    esac
  fi
  kill -0 "$APP" 2>/dev/null || { echo "app closed"; stop_core; exit 0; }   # window was closed
done

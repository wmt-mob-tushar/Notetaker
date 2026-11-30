#!/usr/bin/env bash
# Local test mail server (Mailpit) for Cadence recap emails: SMTP on 127.0.0.1:1025, inbox at http://127.0.0.1:8025.
# Mail never leaves this computer. Usage: scripts/mail.sh start|stop
set -euo pipefail
NAME=cadence-mailpit
case "${1:-start}" in
  start)
    if docker ps --format '{{.Names}}' | grep -qx "$NAME"; then echo "Mailpit already running: http://127.0.0.1:8025"; exit 0; fi
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker run -d --name "$NAME" --restart unless-stopped -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 axllent/mailpit:latest >/dev/null
    echo "Mailpit running. SMTP 127.0.0.1:1025 (no login, security: None) · inbox http://127.0.0.1:8025"
    echo "Settings → Email → SMTP server → Quick setup → Local test inbox (Mailpit)" ;;
  stop) docker rm -f "$NAME" >/dev/null && echo "Mailpit stopped" ;;
  *) echo "usage: $0 start|stop" >&2; exit 1 ;;
esac

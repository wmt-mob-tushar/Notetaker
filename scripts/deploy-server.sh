#!/bin/bash
# Deploy WMT Notetaker (core + bot image) to a Linux server, so bots join from the server instead of this PC.
#
#   bash scripts/deploy-server.sh user@host                 # app + API keys
#   bash scripts/deploy-server.sh user@host --with-account  # also copy the signed-in bot session (Mobile Department)
#
# The server needs: Docker (user in the docker group), bun, ffmpeg, python3 + venv, rsync.
# The dashboard stays on the server's 127.0.0.1:4545 (not public). Open it through an SSH tunnel:
#   ssh -N -L 4545:127.0.0.1:4545 user@host   →   http://localhost:4545
set -euo pipefail
cd "$(dirname "$0")/.."
TARGET="${1:?usage: deploy-server.sh user@host [--with-account]}"
WITH_ACCOUNT="${2:-}"
REMOTE_APP="wmt-notetaker"
DATA="$HOME/WMT-Notetaker"

echo "• checking the server"
ssh "$TARGET" 'bash -s' <<'EOF'
missing=""
for c in docker bun ffmpeg python3 rsync; do command -v $c >/dev/null || [ -x "$HOME/.bun/bin/$c" ] || missing="$missing $c"; done
docker info >/dev/null 2>&1 || missing="$missing docker-access(add user to docker group)"
echo "  host: $(hostname) · $(nproc) CPU · $(free -g | awk '/Mem/{print $2"G RAM ("$7"G free)"}') · disk free $(df -h ~ | awk 'NR==2{print $4}')"
if [ -n "$missing" ]; then echo "✗ missing on server:$missing"; exit 1; fi
EOF

echo "• copying the app"
rsync -az --delete \
  --exclude node_modules --exclude .venv --exclude __pycache__ --exclude desktop --exclude .git \
  ./ "$TARGET:$REMOTE_APP/"

echo "• copying API keys (~/WMT-Notetaker/.env)"
ssh "$TARGET" 'mkdir -p ~/WMT-Notetaker && chmod 700 ~/WMT-Notetaker'
[ -f "$DATA/.env" ] && rsync -a --chmod=F600 "$DATA/.env" "$TARGET:WMT-Notetaker/.env"
if [ "$WITH_ACCOUNT" = "--with-account" ]; then
  echo "• copying the signed-in bot session (bot-profile)"
  rsync -az --delete --exclude 'Singleton*' --exclude '*Cache*' --exclude 'Service Worker' \
    "$DATA/bot-profile/" "$TARGET:WMT-Notetaker/bot-profile/"
  ssh "$TARGET" 'chmod -R go-rwx ~/WMT-Notetaker/bot-profile'
fi

echo "• building on the server (bot image, transcriber, dashboard)"
ssh "$TARGET" "bash -s" <<EOF
set -e
export PATH="\$HOME/.bun/bin:\$PATH"
cd ~/$REMOTE_APP
docker build -q -t wmt-notetaker-bot:latest bot
bash transcriber/setup.sh
(cd mcp && bun install --silent)
(cd dashboard && bun install --silent && bun run build >/dev/null)
EOF

echo "• (re)starting WMT Notetaker core on the server"
ssh "$TARGET" "bash -s" <<EOF
export PATH="\$HOME/.bun/bin:\$PATH"
cd ~/$REMOTE_APP
pkill -f "[b]un core/src/server.ts" || true
setsid nohup bun core/src/server.ts >> ~/WMT-Notetaker/core.log 2>&1 < /dev/null &
for i in \$(seq 1 20); do curl -s -m1 -o /dev/null http://127.0.0.1:4545/api/state && break; sleep 1; done
curl -s -m2 -o /dev/null -w "  core on server: HTTP %{http_code}\n" http://127.0.0.1:4545/api/state
EOF

echo "✓ deployed. Open the dashboard from this PC:"
echo "    ssh -N -L 4545:127.0.0.1:4545 $TARGET    then  http://localhost:4545"

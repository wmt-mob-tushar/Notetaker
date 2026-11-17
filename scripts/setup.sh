#!/bin/bash
# One-time setup for WMT Notetaker on Linux.
set -e
cd "$(dirname "$0")/.."
need() { command -v "$1" >/dev/null || { echo "✗ $1 is required: $2"; exit 1; }; }
need bun "curl -fsSL https://bun.sh/install | bash"
need docker "https://docs.docker.com/engine/install/ (and add yourself to the docker group)"
need ffmpeg "sudo apt install ffmpeg"
need python3 "sudo apt install python3 python3-venv"
command -v claude >/dev/null || echo "! Claude Code CLI not found — AI notes need it: npm i -g @anthropic-ai/claude-code && claude login"
command -v pactl >/dev/null || echo "! pactl not found — local/in-person recording needs PulseAudio or PipeWire-Pulse"

mkdir -p ~/WMT-Notetaker
if [ ! -f ~/WMT-Notetaker/.env ]; then
  printf 'GROQ_API_KEY=\nSARVAM_API_KEY=\n# GOOGLE_CLIENT_ID=\n# GOOGLE_CLIENT_SECRET=\n# LOCAL_INDIC_MODEL=/path/to/ct2-gujarati-whisper\n' > ~/WMT-Notetaker/.env
  chmod 600 ~/WMT-Notetaker/.env
  echo "→ add your API keys to ~/WMT-Notetaker/.env"
fi
echo "• bot engine";     bash bot-engine/lab/start.sh   # Attendee in local Docker (first run builds the image)
echo "• transcriber";    bash transcriber/setup.sh
echo "• MCP server";     (cd mcp && bun install --silent)
echo "• dashboard";      (cd dashboard && bun install --silent && bun run build >/dev/null)
echo "• desktop shell";  (cd desktop && bun install --silent)
echo "✓ done. Start with:  bun run desktop   (or  bun run core  and open http://127.0.0.1:4545)"

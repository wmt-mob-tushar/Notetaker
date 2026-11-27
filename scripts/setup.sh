#!/bin/bash
# One-time setup for WMT Notetaker on Linux: the server, the web app, the Linux desktop app and (unless BOT_URL
# points at a shared bot server) the local bot.
set -e
cd "$(dirname "$0")/.."
source scripts/common.sh
need bun "curl -fsSL https://bun.sh/install | bash"
bot_is_local && need docker "https://docs.docker.com/engine/install/ (and add yourself to the docker group)"
need ffmpeg "sudo apt install ffmpeg"
need python3 "sudo apt install python3 python3-venv"
command -v claude >/dev/null || echo "! Claude Code CLI not found — AI notes need it: npm i -g @anthropic-ai/claude-code && claude login"
command -v pactl >/dev/null || echo "! pactl not found — local/in-person recording needs PulseAudio or PipeWire-Pulse"

mkdir -p ~/WMT-Notetaker
if [ ! -f ~/WMT-Notetaker/.env ]; then
  printf 'GROQ_API_KEY=\nSARVAM_API_KEY=\n# GOOGLE_CLIENT_ID=\n# GOOGLE_CLIENT_SECRET=\n# BOT_URL=https://bot.example.com\n# BOT_API_KEY=\n# LOCAL_INDIC_MODEL=/path/to/ct2-gujarati-whisper\n' > ~/WMT-Notetaker/.env
  chmod 600 ~/WMT-Notetaker/.env
  echo "→ add your API keys to ~/WMT-Notetaker/.env"
fi
echo "• bot";            start_bot_engine                # local Attendee in Docker (first run builds the image), or the shared BOT_URL
echo "• transcriber";    bash server/transcriber/setup.sh
echo "• MCP server";     (cd server/mcp && bun install --silent)
echo "• web app";        (cd apps/web && bun install --silent && bun run build >/dev/null)
echo "• Linux app";      (cd apps/linux && bun install --silent)
echo "✓ done. Start with:  ./start_linux.sh   (or  bun run server  and open http://127.0.0.1:4545)"

# Tech stack

## At a glance

| Layer | Technology | Version |
|---|---|---|
| Runtime (core, MCP, scripts) | **Bun** | 1.3.14 |
| Language | TypeScript | 5.9 |
| Dashboard | **React** + Vite + Tailwind CSS v4 + lucide-react icons | React 19.1 · Vite 7.1 · Tailwind 4.1 |
| Desktop shell | Electron (tray, notifications, power-save blocker) | 38.1 |
| Database | SQLite via `bun:sqlite` (WAL mode, FTS5 search) | built into Bun |
| Bot engine | **Attendee** (self-hosted, Elastic License 2.0) with WMT patches | local copy in `bot-lab/attendee` |
| Bot engine internals | Django + Django REST Framework, Celery, gunicorn, Selenium + Chrome, PulseAudio, ffmpeg | Django 5.2 · DRF 3.18 · Celery 5.4 · Chrome 134 |
| Bot engine services | PostgreSQL, Redis, versitygw (S3-compatible storage) | Postgres 15.3 · Redis 7 · versitygw 1.10 |
| Built-in bot (fallback) | Node 22 + playwright-core, Google Chrome on Xvfb, xdotool, PulseAudio, ffmpeg | playwright-core 1.55 |
| Transcriber | **Python** (stdlib HTTP server, thread pool) | Python 3.10 |
| Local STT | faster-whisper (CTranslate2), onnx-asr + onnxruntime (NVIDIA Parakeet) | faster-whisper 1.2 · onnx-asr 0.12 · onnxruntime 1.23 |
| Cloud STT | Groq Whisper (`whisper-large-v3-turbo`, `whisper-large-v3`), Sarvam (`saaras:v4`) | REST APIs |
| AI notes | **Claude Code CLI** (`claude -p`) + our MCP server (`@modelcontextprotocol/sdk`, zod) | Claude Code 2.1 · MCP SDK 1.32 |
| Google | Calendar API (events + attendee), Gmail API (send), OAuth 2.0 desktop flow | REST |
| Media | ffmpeg (audio extract, probe, live chunks) | 4.4+ |
| Containers | Docker Engine + Compose v2 | 24+ |

## Why these choices

- **Bun** runs TypeScript directly, ships SQLite and an S3 client, and starts in milliseconds. Core has **no npm dependencies**: only Bun built-ins.
- **SQLite** is a single file in `~/WMT-Notetaker/`. It is shared by core and the MCP server, with no database server to run.
- **Attendee** handles the hard part, a reliable Meet bot with working audio. We drive it only through its REST API, so swapping engines touches one file (`core/src/attendee.ts`).
- **Python for STT**, because the speech libraries (faster-whisper, onnx-asr) live there. Cloud calls use plain HTTP, not vendor SDKs.
- **Claude Code + MCP** instead of calling an LLM API directly. Claude reads the transcript in pages and writes structured results through tools, which suits long meetings, and it uses the team's existing Claude login.

## External services and keys

| Service | Used for | Where the key lives |
|---|---|---|
| Groq | Language detection, Whisper transcription | `GROQ_API_KEY` in `~/WMT-Notetaker/.env` |
| Sarvam AI | Hindi / Gujarati / Indian-language transcription, in-person diarization | `SARVAM_API_KEY` in `~/WMT-Notetaker/.env` |
| Anthropic (via Claude Code) | Summary, MOM, action items | Claude Code's own login (`claude login`) |
| Google Cloud OAuth client | Calendar sync, Gmail recap | Settings page (client ID/secret), token in `~/WMT-Notetaker/secrets/` |
| Attendee (local) | Meeting bot | API key in `bot-lab/attendee/lab/.api_key` (created by its `start.sh`) |

## Licences

| Component | Licence | Notes |
|---|---|---|
| WMT Notetaker code | Internal (WebMob) | — |
| Attendee | Elastic License 2.0 | Free to self-host for our own use. Not allowed to be sold as a hosted bot service. Our changes are listed in `bot-lab/attendee/MODIFIED-BY-WMT.md` |
| Vexa (ideas for the built-in bot) | Apache-2.0 | Attribution in `bot/NOTICE` |
| Meetily (local-capture design) | MIT | Design reference only |
| Parakeet weights | CC-BY-4.0 (NVIDIA) | Downloaded on first use |

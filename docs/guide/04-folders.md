# Folders & files

One repo, `wmt-notetaker/`, holds separate projects. Each builds and starts on its own, and they talk over HTTP. Your data lives in `~/WMT-Notetaker/`.

<!-- diagram:folders -->

| Project | Folder | What it is | Start it |
|---|---|---|---|
| Website | `apps/web/` | React + Tailwind UI. Built into `apps/web/dist`, which the server serves | `bun run build` · dev: `bun run dev:web` |
| Linux app | `apps/linux/` | Electron app: window, tray, native reminders. AppImage + .deb | `./start_linux.sh` · installers: `bun run linux:dist` |
| Windows app | `apps/windows/` | The same Electron app for Windows. NSIS .exe installer | `start_windows.bat` · installer: `bun run windows:dist` (on Windows) |
| Desktop shell | `packages/desktop-shell/` | Shared by the Linux and Windows apps: server connection, tray, notifications | — |
| Server | `server/` | API, SQLite, scheduler, Google Calendar/Gmail, local capture, pipeline, transcriber, MCP, prompts | `./start_server.sh` · `bun run server` |
| Meeting bot | `bot/` | Attendee (ELv2) with WMT patches: joins Meet and records it. Local Docker (`lab/`) or one shared bot server (`deploy/`) | `bun run bot:start` · server: `bot/deploy/up.sh` |

For now the Linux and Windows apps show the website inside their window. They can later be replaced by native apps (and a mobile app can be added under `apps/`) without changing the server or the bot.

The desktop apps connect to the server at `http://127.0.0.1:4545` by default and start it themselves when it is not running. *Tray → Change server…* points them at a shared server instead; the URL is saved in the app's `config.json`, and `WMT_SERVER_URL` overrides it.

## `wmt-notetaker/`, the repo root

| Path | What it is |
|---|---|
| `package.json` | Root scripts: `server`, `build`, `dev:web`, `linux`, `linux:dist`, `windows`, `windows:dist`, `bot:start`, `bot:stop`, `bot:test`, `setup`, `test`, `typecheck` |
| `start_*.sh` / `start_*.bat` | Launchers: `linux` / `windows` (desktop app), `web` (server + browser), `server` (headless). They start the local bot when `BOT_URL` is not set |
| `README.md` | Short intro and quick start |
| `docs/guide/*.md` | **This documentation.** Rendered by the website's Docs page |
| `docs/RESEARCH.md` | Original research: MeetGeek limits, open-source survey, STT comparison |
| `docs/ARCHITECTURE.md` | Pointer to this guide |
| `scripts/setup.sh` | One-time setup: checks tools, starts the bot, installs transcriber / MCP / website / Linux app |
| `scripts/bot-test.ts` | `bun run bot:test <meet-url>`: send a bot from the terminal and follow it |

## `server/`, the server

| Path | What it is |
|---|---|
| `package.json` | `bun run start`, `test`, `typecheck` |
| `.env.example` | Google OAuth, token encryption, `BOT_URL` / `BOT_API_KEY`, `WEB_DIST` |
| `prompts/mom.md` | The instruction Claude follows to write summary, MOM and action items |
| `prompts/templates/*.md` | Template-specific focus: standard, client call, stand-up, sprint planning, interview |

### `server/src/`, the Bun service (port 4545)

| File | Responsibility |
|---|---|
| `server.ts` | HTTP server: REST API (`/api/*`), SSE stream, serves the website build (`apps/web/dist`, or `WEB_DIST`). Starts scheduler, re-attaches bots, resumes pipelines, starts the transcriber |
| `config.ts` | Paths (`~/WMT-Notetaker`, the website build), ports, the `Settings` type and defaults, loads `server/.env` and `~/WMT-Notetaker/.env` |
| `db.ts` | SQLite schema (meetings, transcripts, summaries, action_items, calendar_events, emails, settings, FTS search) and helpers |
| `events.ts` | `emit()` for live events to the dashboard (SSE), `log()` |
| `attendee.ts` | **Bot client**: talks to the bot at `BOT_URL` (local `bot/lab` by default): create bot, poll state, leave, download the MP4 when it ends, write `audio.flac`, `speakers.jsonl`, `roster.json`, hand off to the pipeline |
| `bot.ts` | Thin entry point (`startBot`, `stopBot`, `activeBots`, `recoverBots`) that forwards to `attendee.ts` |
| `scheduler.ts` | Every 20 s: calendar sync (every 2 min), reminders, auto-join rules, starts bots just before meetings |
| `pipeline.ts` | After capture: transcription → import transcript → Claude summary → email draft → `ready`. Resumes after restarts |
| `transcribe.ts` | Starts/talks to the Python transcriber (jobs, status, engines, estimates) |
| `summarize.ts` | Runs `claude -p` with our MCP server and an allow-list of tools |
| `email.ts` | Builds the HTML recap and sends it through Gmail |
| `google.ts` | Google OAuth, Calendar sync (Meet links, attendees), Gmail send |
| `capture.ts` | Local and in-person recording with ffmpeg + PulseAudio (mic and system audio as separate tracks) |

### `apps/web/`, the website (React)

| File | Responsibility |
|---|---|
| `src/App.tsx` | Shell: sidebar, routing (hash routes), toasts, reminders banner, status panel |
| `src/api.ts` | `api()` fetch helper, `useData()` hook, `useEvents()` SSE hook, time formatting |
| `src/ui.tsx` | Shared components: Button, Card, SectionTitle, StatusChip, Pill … |
| `src/md.tsx` | Small safe Markdown renderer for MOM |
| `src/pages/Home.tsx` | Paste a Meet link, live bots, today's meetings, recent notes |
| `src/pages/Meetings.tsx` | All meetings with search and filters |
| `src/pages/MeetingDetail.tsx` | Video player, synced transcript, Summary / MOM / Action items / Email tabs, exports |
| `src/pages/Calendar.tsx` | Upcoming events with per-event auto-join toggles |
| `src/pages/Actions.tsx` | Action items across meetings (owner, due, done) |
| `src/pages/Record.tsx` | Local capture / in-person recording / upload |
| `src/pages/Settings.tsx` | Bot name, timeouts, chat notice, STT mode, language, AI template, email, Google |
| `src/pages/Docs.tsx` | This guide, with the architecture diagrams |
| `public/logo.jpeg` | WMT logo |

### `server/transcriber/`, Python STT service (port 8766)

| File | Responsibility |
|---|---|
| `server.py` | HTTP API: `POST /jobs`, `GET /jobs/<id>`, `GET /engines`, `GET /estimate` |
| `router.py` | Language detection, hybrid / cloud / local routing, parallel chunks, per-chunk fallback, ETA |
| `audio.py` | ffmpeg helpers: probe, silence-aware chunking, WAV conversion |
| `speakers.py` | Aligns words with `speakers.jsonl` speaking intervals; smoothing; segment splits |
| `formats.py` | SRT / VTT / TXT export |
| `providers/groq.py` · `sarvam.py` | Cloud engines (Groq Whisper; Sarvam saaras:v4 + batch diarization) |
| `providers/local_parakeet.py` · `local_whisper.py` · `local_indic.py` | Offline engines |
| `providers/http.py` · `text.py` | Multipart HTTP with retries; text clean-up and hallucination filters |
| `setup.sh` | Creates `.venv` with faster-whisper and onnx-asr |

### `server/mcp/`, MCP server for Claude

`src/index.ts` exposes 8 tools over stdio: `list_meetings`, `get_meeting`, `get_transcript`, `get_participants`, `search_transcripts`, `save_summary`, `save_action_items`, `list_action_items`. It reads and writes the same SQLite file as the server.

### `server/assets/`

| File | What it is |
|---|---|
| `bot-camera.jpg` | The Cadence logo poster sent to Attendee as the bot's camera image |
| `logo-src.jpeg` | Source logo |

## `apps/linux/`, `apps/windows/` and `packages/desktop-shell/`, the desktop apps

| Path | What it is |
|---|---|
| `apps/linux/main.cjs` · `apps/windows/main.cjs` | App entry: loads the shared shell (Windows also sets its AppUserModelID for toasts) |
| `apps/*/package.json` | Electron + electron-builder config: Linux → AppImage + .deb, Windows → NSIS .exe; output in `release/` |
| `apps/linux/wmt-notetaker.desktop` | Launcher entry for running from source (the .deb / AppImage install their own) |
| `packages/desktop-shell/shell.cjs` | Connects to the server (starts the local one if needed), opens the window, tray menu, native reminders, power-save blocker while a bot is live |
| `packages/desktop-shell/connect.html` · `preload.cjs` | The *Connect to a server* window shown when no server answers |
| `packages/desktop-shell/assets/` | App and tray icons |

## `bot/`, the meeting bot (Attendee)

| Path | What it is |
|---|---|
| `bots/`, `accounts/`, `attendee/` | Attendee's Django apps (upstream code) |
| `bots/google_meet_bot_adapter/google_meet_chromedriver_payload.js` | **WMT patch:** meeting area fills the whole frame; the bot's self-view is un-mirrored |
| `bots/google_meet_bot_adapter/google_meet_ui_methods.py` | **WMT patch:** `GOOGLE_MEET_SKIP_CAPTIONS` (now `false`) controls whether the bot turns Meet captions on |
| `bots/bot_controller/bot_controller.py` | **WMT patch:** "blocked by Google" ends the bot cleanly (no Kubernetes restart) |
| `lab/` | Our local setup: `docker-compose.lab.yaml`, `start.sh` / `stop.sh`, `bootstrap.py` (bucket + API key); `.api_key`, `minio.env`, `data/` are created locally and git-ignored |
| `deploy/` | Shared bot server package: compose, Caddy, `up.sh`, backups, README. WMT Notetaker servers reach it with `BOT_URL` + `BOT_API_KEY` |
| `docs/` | Upstream Attendee API docs (`openapi.yml`, webhooks, participant events …) |
| `MODIFIED-BY-WMT.md` | Required ELv2 notice listing our changes |

## `~/WMT-Notetaker/`, your data

| Path | What it is |
|---|---|
| `notetaker.sqlite` | All meetings, transcripts, summaries, action items, settings |
| `meetings/<id>/` | One folder per meeting (see *Meeting flow → Files*) |
| `.env` | `GROQ_API_KEY`, `SARVAM_API_KEY`, optional Google client, optional `BOT_URL` / `BOT_API_KEY` |
| `secrets/` | Google OAuth token (mode 700) |
| `mcp.json` | MCP config generated for `claude -p` |
| `core.log`, `transcriber.log` | Logs |

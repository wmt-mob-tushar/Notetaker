# Folders & files

Two folders make up the system: the app (`Demo/wmt-notetaker/`) and the bot engine (`Demo/bot-lab/attendee/`). Your data lives in `~/WMT-Notetaker/`.

<!-- diagram:folders -->

## `wmt-notetaker/`, the app

| Path | What it is |
|---|---|
| `package.json` | Root scripts: `core`, `build`, `dev:dashboard`, `desktop`, `bot:build`, `bot:test`, `setup` |
| `README.md` | Short intro and quick start |
| `docs/guide/*.md` | **This documentation.** Rendered by the dashboard's Docs page |
| `docs/RESEARCH.md` | Original research: MeetGeek limits, open-source survey, STT comparison |
| `docs/ARCHITECTURE.md` | Pointer to this guide |
| `prompts/mom.md` | The instruction Claude follows to write summary, MOM and action items |
| `prompts/templates/*.md` | Template-specific focus: standard, client call, stand-up, sprint planning, interview |
| `scripts/setup.sh` | One-time setup: checks tools, builds bot image, installs transcriber / MCP / dashboard / desktop |
| `scripts/bot-test.ts` | `bun run bot:test <meet-url>`: send a bot from the terminal and follow it |
| `scripts/deploy-server.sh` | Older helper to copy core + the built-in bot to a Linux server over SSH |

### `core/src/`, the Bun service (port 4545)

| File | Responsibility |
|---|---|
| `server.ts` | HTTP server: REST API (`/api/*`), SSE stream, serves `dashboard/dist`. Starts scheduler, re-attaches bots, resumes pipelines, starts the transcriber |
| `config.ts` | Paths (`~/WMT-Notetaker`), ports, the `Settings` type and defaults, loads `~/WMT-Notetaker/.env` |
| `db.ts` | SQLite schema (meetings, transcripts, summaries, action_items, calendar_events, emails, settings, FTS search) and helpers |
| `events.ts` | `emit()` for live events to the dashboard (SSE), `log()` |
| `attendee.ts` | **Attendee engine**: create bot, poll state, leave, download MP4 from S3, write `audio.flac`, `speakers.jsonl`, `roster.json`, hand off to the pipeline |
| `bot.ts` | Engine router (`botEngine` setting) and the **built-in Docker bot**: `docker run`, status polling, respawn on Google refusals, bot-account sign-in window |
| `scheduler.ts` | Every 20 s: calendar sync (every 2 min), reminders, auto-join rules, starts bots just before meetings |
| `pipeline.ts` | After capture: transcription → import transcript → Claude summary → email draft → `ready`. Resumes after restarts |
| `transcribe.ts` | Starts/talks to the Python transcriber (jobs, status, engines, estimates) |
| `summarize.ts` | Runs `claude -p` with our MCP server and an allow-list of tools |
| `email.ts` | Builds the HTML recap and sends it through Gmail |
| `google.ts` | Google OAuth, Calendar sync (Meet links, attendees, adding the bot as guest), Gmail send |
| `capture.ts` | Local and in-person recording with ffmpeg + PulseAudio (mic and system audio as separate tracks) |
| `live.ts` | Live transcript while the built-in bot is in a call (6-second chunks → Groq) |

### `dashboard/`, the React UI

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
| `src/pages/Settings.tsx` | Bot name and engine, quality, timeouts, STT mode, language, AI template, email, Google, bot account |
| `src/pages/Docs.tsx` | This guide, with the architecture diagrams |
| `public/logo.jpeg` | WMT logo |

### `transcriber/`, Python STT service (port 8766)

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

### `mcp/`, MCP server for Claude

`src/index.ts` exposes 8 tools over stdio: `list_meetings`, `get_meeting`, `get_transcript`, `get_participants`, `search_transcripts`, `save_summary`, `save_action_items`, `list_action_items`. It reads and writes the same SQLite file as core.

### `bot/`, built-in Docker bot (fallback engine)

| File | Responsibility |
|---|---|
| `Dockerfile`, `entrypoint.sh` | Chrome + Xvfb + PulseAudio (virtual speaker and mic) + ffmpeg + noVNC |
| `src/index.ts` | Launches Chrome (persistent signed-in profile or guest), runs join → record → leave |
| `src/meet/join.ts` · `selectors.ts` | Pre-join screen, waiting room, refusals, re-knocks; all Meet selectors in one file |
| `src/meet/inmeeting.ts` | Chat notice, speaker timeline, roster, end detection |
| `src/meet/camera-hook.ts` · `audio-hook.ts` | WMT logo camera; remote-track playback (sink) and audio diagnostics |
| `src/record.ts` · `x11.ts` · `lifecycle.ts` | ffmpeg recorder; real X11 mouse/keyboard input; status.json / meta.json |
| `assets/camera-1280x720.jpg` | The WMT logo frame. **Also used as Attendee's bot camera image** |

### `desktop/`, Electron shell

`main.cjs` starts core, opens the dashboard window and puts an icon in the tray. It shows native reminders and holds a power-save blocker while a bot is live. `wmt-notetaker.desktop` is the Linux launcher entry.

## `bot-lab/attendee/`, the bot engine

| Path | What it is |
|---|---|
| `bots/`, `accounts/`, `attendee/` | Attendee's Django apps (upstream code) |
| `bots/google_meet_bot_adapter/google_meet_chromedriver_payload.js` | **WMT patch:** meeting area fills the whole frame; the bot's self-view is un-mirrored |
| `bots/google_meet_bot_adapter/google_meet_ui_methods.py` | **WMT patch:** `GOOGLE_MEET_SKIP_CAPTIONS=true` keeps captions off (no empty band) |
| `bots/bot_controller/bot_controller.py` | **WMT patch:** "blocked by Google" ends the bot cleanly (no Kubernetes restart) |
| `lab/` | Our local setup: `docker-compose.lab.yaml`, `start.sh` / `stop.sh`, `bootstrap.py` (bucket + API key), test page on :5102 |
| `deploy/` | Production server package (bot only): compose, Caddy, `up.sh`, backups, README |
| `MODIFIED-BY-WMT.md` | Required ELv2 notice listing our changes |

## `~/WMT-Notetaker/`, your data

| Path | What it is |
|---|---|
| `notetaker.sqlite` | All meetings, transcripts, summaries, action items, settings |
| `meetings/<id>/` | One folder per meeting (see *Meeting flow → Files*) |
| `.env` | `GROQ_API_KEY`, `SARVAM_API_KEY`, optional Google client |
| `secrets/` | Google OAuth token (mode 700) |
| `bot-profile/` | Signed-in Chrome profile for the built-in bot |
| `mcp.json` | MCP config generated for `claude -p` |
| `core.log`, `transcriber.log` | Logs |

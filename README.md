# WMT Notetaker

WMT Notetaker is WebMob's internal replacement for MeetGeek. It works like this:

- **Bot:** a bot called **"WMT Notetaker"** joins Google Meet, either on its own from your calendar or when you paste a link.
- **Recording:** it saves **1080p video and audio to this computer**.
- **Transcription:** after the meeting it transcribes English, Hindi, Gujarati and mixed speech with a hybrid set of engines.
- **Notes:** **local Claude Code** writes the summary, MOM and action items.
- **Email:** it emails a recap to the participants.
- **Other recordings:** you can also record calls on this computer, or in-person meetings, with no bot.

Every feature, explained step by step, and the future scope (mobile app for in-person meetings, the next desktop app, Zoom/Teams, integrations) are in [docs/guide/10-features-and-roadmap.md](docs/guide/10-features-and-roadmap.md). The full documentation (architecture diagrams, tech stack, folders, flows, API) is in [docs/guide/](docs/guide/) and on the website's **Docs** page (http://127.0.0.1:4545/#/docs). The original research is in [docs/RESEARCH.md](docs/RESEARCH.md).

## Quick start

```bash
bun run setup            # checks tools, starts the bot, installs the transcriber / MCP / website / Linux app
# add GROQ_API_KEY / SARVAM_API_KEY to ~/WMT-Notetaker/.env
./start_linux.sh         # Linux app: window + tray (starts the local server and bot) · Windows: start_windows.bat
./start_web.sh           # or: server + website in your browser → http://127.0.0.1:4545
./start_server.sh        # or: headless server only
bun run bot:start        # (re)start the local bot if it is down · bun run bot:stop to stop it
```

### Projects

The repo holds separate projects. Each one builds and starts on its own:

| Project | Folder | Run | Build / ship |
|---|---|---|---|
| Website | `apps/web/` | `bun run dev:web` (dev, proxies `/api` to the server) | `bun run build` → `apps/web/dist`, served by the server |
| Linux app | `apps/linux/` | `bun run linux` | `bun run linux:dist` → `apps/linux/release/` (AppImage + .deb) |
| Windows app | `apps/windows/` | `bun run windows` | `bun run windows:dist` on Windows → `apps/windows/release/` (NSIS .exe) |
| Server | `server/` | `bun run server` | copy `server/` + `apps/web/dist` (set `WEB_DIST`) |
| Meeting bot | `bot/` | `bun run bot:start` (local Docker) | `bot/deploy/up.sh` on a bot server ([bot/deploy/README.md](bot/deploy/README.md)) |

- **Desktop apps → server:** the Linux and Windows apps connect to `http://127.0.0.1:4545` and start that server themselves. *Tray → Change server…* (or `WMT_SERVER_URL`) points them at a shared server. For now they show the website inside their window, and native apps can replace them later.
- **Server → bot:** the server sends bots through `BOT_URL` (default: the local `bot/lab` stack). To use one shared bot server for everyone, set `BOT_URL` and `BOT_API_KEY` in `server/.env` or `~/WMT-Notetaker/.env`. When a meeting ends, the server downloads the recording from the bot.

**Requirements:**
- Linux
- Docker (your user in the `docker` group), only for the local bot
- Bun
- ffmpeg
- Python 3.10+
- PulseAudio or PipeWire-Pulse
- Claude Code CLI, signed in

## First-time configuration (Settings page)

1. **Google account** (Calendar auto-join + Gmail recap).
   - In Google Cloud Console, enable the *Google Calendar API* and the *Gmail API*.
   - Create an OAuth client of type **Desktop app**.
   - Paste its ID and secret into Settings, then click **Connect Google**.
2. **Google Meet settings** for meetings the bot should join: *Host controls → Meeting access → Open*, be in the call, and admit **WMT Notetaker** from the waiting room.
3. **Transcription mode** — Hybrid (default), Cloud only, or Offline only.

## Hybrid transcription routing

The language is detected with Groq turbo on 3 short samples, and the majority wins.

| Detected language | Engine |
|---|---|
| English | Parakeet v2 (local, free) |
| Other European | Parakeet v3 (local, free) |
| Hindi, Gujarati, other Indian | Sarvam saaras:v4 |
| Anything else | Groq Whisper turbo |

- **Mixed:** setting the language to Mixed, or samples that disagree, splits the audio into ~2-minute sections, and each section is routed on its own.
- **Fallbacks:** Parakeet → Groq → Whisper, Sarvam → Groq large-v3 → Whisper.
- **Offline only:** Parakeet v2/v3 plus Whisper large-v3-turbo. The dashboard shows a time estimate before you start.

## Layout

| Folder | What |
|---|---|
| `apps/web/` | React + Tailwind website |
| `apps/linux/` · `apps/windows/` | Electron desktop apps: tray, native reminders, keeps the machine awake while recording |
| `packages/desktop-shell/` | Code shared by the two desktop apps (server connection, tray, notifications) |
| `server/src/` | Bun service on :4545. SQLite, pipeline, scheduler, Google Calendar/Gmail, local capture, API, serves the website |
| `server/transcriber/` | Python service on :8766. Groq / Sarvam / Parakeet / Whisper providers, router, speaker alignment |
| `server/mcp/` | `wmt-notetaker` MCP server. Claude reads transcripts and saves summaries through it |
| `server/prompts/` | MOM prompt + templates (standard, client call, stand-up, sprint, interview) |
| `bot/` | The meeting bot: a self-hosted copy of [Attendee](https://github.com/attendee-labs/attendee) (ELv2) with WMT patches. Local Docker (`lab/`) or a shared bot server (`deploy/`) |

Data lives in `~/WMT-Notetaker/`: `meetings/<id>/`, `notetaker.sqlite`, `.env`, and logs.

## Useful commands

```bash
bun run bot:test https://meet.google.com/abc-defg-hij     # send the bot and follow its status
claude mcp add wmt-notetaker -- bun $(pwd)/server/mcp/src/index.ts  # ask Claude about your meetings
sudo apt install ./apps/linux/release/cadence-linux_0.1.0_amd64.deb   # install the Linux app (after bun run linux:dist)
```

## Credits

- Meeting bot: [Attendee](https://github.com/attendee-labs/attendee) (Elastic License 2.0), modified by WMT; see `bot/MODIFIED-BY-WMT.md`.
- The local-capture design is informed by [Meetily](https://github.com/Zackriya-Solutions/meetily) (MIT).
- Parakeet weights: NVIDIA, CC-BY-4.0.

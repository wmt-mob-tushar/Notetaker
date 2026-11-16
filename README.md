# WMT Notetaker

WMT Notetaker is WebMob's internal replacement for MeetGeek. It works like this:

- **Bot:** a bot called **"WMT Notetaker"** joins Google Meet, either on its own from your calendar or when you paste a link.
- **Recording:** it saves **1080p video and audio to this computer**.
- **Transcription:** after the meeting it transcribes English, Hindi, Gujarati and mixed speech with a hybrid set of engines.
- **Notes:** **local Claude Code** writes the summary, MOM and action items.
- **Email:** it emails a recap to the participants.
- **Other recordings:** you can also record calls on this computer, or in-person meetings, with no bot.

The full documentation (architecture diagrams, tech stack, folders, flows, API) is in [docs/guide/](docs/guide/) and on the dashboard's **Docs** page (http://127.0.0.1:4545/#/docs). The original research is in [docs/RESEARCH.md](docs/RESEARCH.md).

## Quick start

```bash
bun run setup            # checks tools, starts the bot engine (Attendee), installs the transcriber/dashboard/desktop
# add GROQ_API_KEY / SARVAM_API_KEY to ~/WMT-Notetaker/.env
bun run desktop          # tray app + dashboard window (starts the core automatically)
# or headless:  bun run core   → http://127.0.0.1:4545
bun run bot:start        # (re)start the bot engine if it is down · bun run bot:stop to stop it
```

**Requirements:**
- Linux
- Docker (your user in the `docker` group)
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
| `bot-engine/` | The meeting bot: a self-hosted copy of [Attendee](https://github.com/attendee-labs/attendee) (ELv2) with WMT patches, run in local Docker (`lab/`); `deploy/` for a future server |
| `core/` | Bun service on :4545. SQLite, pipeline, scheduler, Google Calendar/Gmail, local capture, API, serves the dashboard |
| `transcriber/` | Python service on :8766. Groq / Sarvam / Parakeet / Whisper providers, router, speaker alignment |
| `mcp/` | `wmt-notetaker` MCP server. Claude reads transcripts and saves summaries through it |
| `prompts/` | MOM prompt + templates (standard, client call, stand-up, sprint, interview) |
| `dashboard/` | React + Tailwind UI |
| `desktop/` | Electron shell: tray, native reminders, keeps the machine awake while recording |

Data lives in `~/WMT-Notetaker/`: `meetings/<id>/`, `notetaker.sqlite`, `.env`, and logs.

## Useful commands

```bash
bun run bot:test https://meet.google.com/abc-defg-hij     # send the bot and follow its status
claude mcp add wmt-notetaker -- bun $(pwd)/mcp/src/index.ts  # ask Claude about your meetings
cp desktop/wmt-notetaker.desktop ~/.local/share/applications/ # app launcher entry
```

## Credits

- Meeting bot: [Attendee](https://github.com/attendee-labs/attendee) (Elastic License 2.0), modified by WMT; see `bot-engine/MODIFIED-BY-WMT.md`.
- The local-capture design is informed by [Meetily](https://github.com/Zackriya-Solutions/meetily) (MIT).
- Parakeet weights: NVIDIA, CC-BY-4.0.

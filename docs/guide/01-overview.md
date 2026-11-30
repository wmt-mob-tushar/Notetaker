# Overview

**WMT Notetaker** is WebMob Technologies' in-house replacement for MeetGeek. A bot named **"WMT Notetaker"**, with the WMT logo as its camera, joins a Google Meet and records the whole call (1080p video plus audio). Afterwards it transcribes the meeting in English, Hindi, Gujarati or mixed speech, and local Claude Code writes the summary, Minutes of Meeting (MOM) and action items. A recap email is drafted for the participants.

Everything runs on your own machine. Recordings, transcripts and notes stay in `~/WMT-Notetaker/`. Nothing goes to a third-party notetaker service.

## What it does

| Feature | How |
|---|---|
| Bot joins Google Meet | Paste a link on Home, or let the calendar auto-join. The bot engine is **Attendee** (self-hosted, its own project in `bot/`: local Docker, or one shared bot server) |
| Records the meeting | 1920×1080 MP4 (gallery view, H.264 + AAC) plus a 48 kHz FLAC audio track |
| Who said what | Speaking events from the bot are matched to transcript words |
| Multilingual transcript | Hybrid router: Parakeet (local) for English, Sarvam for Hindi and Gujarati, Groq Whisper for the rest. Fallbacks are automatic |
| AI notes | `claude -p` plus our MCP server write the summary, decisions, MOM and action items into SQLite |
| Recap email | HTML recap with action items and the transcript attached, sent through Gmail. The default is *review before send* |
| Calendar | Google Calendar sync every 2 minutes, reminders, and auto-join rules (all / hosted / external / off) |
| No-bot recording | Record a call on this PC (mic and system audio as separate tracks), an in-person meeting, or upload a file |
| Search and ask Claude | Full-text search, plus the MCP server in your own Claude Code ("what did the client decide last week?") |

## Quick start

```bash
cd ~/WMT/WorkSpace/Demo/wmt-notetaker
bun run bot:start   # bot engine (Attendee in Docker); containers auto-restart after reboot
bun run server      # server + web app → http://localhost:4545
```

1. Open **http://localhost:4545**. The status panel at the bottom left should show *Bot engine*, *Claude Code* and *Transcription* in green.
2. Start a Google Meet. Under **Host controls → Meeting access**, choose **Open** (the bot joins as a guest).
3. Paste the Meet link on **Home** and press **Send bot**. When **WMT Notetaker** asks to join, admit it.
4. End the call or press **Stop**. The meeting moves through *Saving video → Transcribing → Writing notes → Ready*.

## Pages in this guide

- **Architecture**: how the pieces connect, with diagrams
- **Tech stack**: every language, framework, service and version
- **Folders & files**: what each file in the repo does
- **Meeting flow**: status lifecycle, the bot engines, what lands on disk
- **Transcription**: the language router and its engines
- **AI notes & email**: Claude, the MCP tools, templates and the recap
- **API & data**: REST endpoints, live events, SQLite tables
- **Run & operate**: setup, settings, troubleshooting, and hosting the bot on a server
- **Features & roadmap**: every feature step by step, and the future scope (mobile, desktop, more)

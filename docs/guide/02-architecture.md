# Architecture

WMT Notetaker is a set of small local services. One process, **core** (Bun, port 4545), owns the database and orchestrates the rest:
- it sends the bot through Attendee's API;
- it hands the audio to the transcriber;
- it asks Claude Code to write the notes;
- it serves the dashboard.

<!-- diagram:system -->

## Components

| Component | Runs as | Port | Role |
|---|---|---|---|
| Dashboard | React SPA served by core | 4545 | All UI: Home, Meetings, Calendar, Action items, Record, Settings, Docs |
| Core | `bun core/src/server.ts` | 127.0.0.1:4545 | REST API + live events (SSE), SQLite, scheduler, pipeline, Google Calendar/Gmail, local capture |
| Attendee bot engine | Docker Compose project `attendee-lab` | 127.0.0.1:5120 (API), 5121 (S3) | Starts a headful Chrome per meeting, joins Meet, records MP4, tracks participants/speech |
| Transcriber | Python, started by core | 127.0.0.1:8766 | Language detection, routing to Groq / Sarvam / Parakeet / Whisper, speaker alignment |
| MCP server | `bun mcp/src/index.ts` (stdio) | — | Lets Claude read transcripts and save summaries/action items |
| Claude Code | `claude -p` (local CLI) | — | Writes summary, MOM, action items through the MCP tools |
| Desktop shell (optional) | Electron | — | Tray, native reminders, keeps the PC awake while a bot is live |
| Built-in bot (fallback) | `docker run wmt-notetaker-bot` | VNC on random port | Our own Playwright Meet bot; used only when *Bot engine = Built-in* |

## Bot engine: Attendee

The **Attendee** stack runs the meeting bots. It is an open-source (ELv2) bot server, self-hosted in local Docker.

<!-- diagram:attendee -->

- **Joining:** core calls `POST /api/v1/bots` with the meeting link, bot name *WMT Notetaker*, the WMT logo (`bot/assets/camera-1280x720.jpg`) as the camera image, gallery view and auto-leave timeouts.
- **Recording:** the worker container launches Chrome on a virtual display. Every remote WebRTC audio track is fed into an `AudioContext`, so Chrome decodes the call audio. ffmpeg records the screen and the PulseAudio output to MP4.
- **Tracking:** core polls `GET /bots/{id}` every 3 seconds and maps Attendee's states to ours.
- **Collecting the result:** when the bot is `ended`, core:
  - copies the MP4 from Attendee's S3 into the meeting folder;
  - extracts `audio.flac`;
  - writes `speakers.jsonl` and `roster.json` from participant data;
  - starts the pipeline.

> **Why Attendee?** Our first bot recorded silence. Chrome only decodes a remote WebRTC audio track that has a *sink*, and Meet never gave the bot's tracks one (packets arrived, decoded samples stayed 0). Attendee consumes every track itself, so the audio is always there.

## Pipeline after the call

<!-- diagram:pipeline -->

Each step is resumable. If core restarts, meetings stuck in *finalizing / transcribing / summarizing* pick up where they stopped. Attendee bots that are still running are re-attached.

## Design choices

- **Record first, transcribe after.** This gives better accuracy and cost than streaming STT, and the recording is never lost if a provider fails.
- **Speaker names from the meeting, not diarization.** Attendee reports who is speaking when. Words get the speaker active at that moment. Diarization is only used for in-person recordings.
- **Local AI.** Claude Code runs on this PC with a restricted tool list (only our MCP tools), so transcripts never leave the machine except to Anthropic for the summary itself.
- **One folder per meeting.** Everything about a meeting (video, audio, transcript, logs) sits in `~/WMT-Notetaker/meetings/<id>/`, so it's easy to inspect, back up or delete.

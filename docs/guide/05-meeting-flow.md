# Meeting flow

## Status lifecycle

Every meeting row has a `status`. The dashboard chip, toasts and the pipeline all follow it.

<!-- diagram:lifecycle -->

| Status | Meaning | Set by |
|---|---|---|
| `scheduled` | Calendar event the bot will join | scheduler |
| `joining` | Bot created / Chrome opening Meet | engine poll |
| `waiting_room` | Bot asked to join; a host must admit **WMT Notetaker** | engine poll |
| `recording` | Bot is in the call and recording | engine poll |
| `finalizing` | Bot left; MP4 being saved / downloaded, audio extracted | engine poll, `attendee.ts` |
| `transcribing` | Transcriber job running (progress % and ETA shown) | `pipeline.ts` |
| `summarizing` | Claude is writing summary, MOM, action items | `pipeline.ts` |
| `ready` | Everything done; email draft waiting (if review mode) | `pipeline.ts` |
| `failed` | `error` explains why (e.g. host denied, nobody admitted, Meet blocked the guest) | any step |

## How a bot meeting runs (Attendee engine)

<!-- diagram:sequence -->

1. **Start.** You paste a link on Home (`POST /api/meetings`), or the scheduler auto-joins a calendar event. Core creates the meeting row and folder, then calls `startBot()`, which routes to `startAttendeeBot()`.
2. **Create the bot.** Core sends `POST /api/v1/bots` to Attendee with:
   ```json
   { "meeting_url": "...", "bot_name": "WMT Notetaker",
     "bot_image": { "type": "image/jpeg", "data": "<WMT logo base64>" },
     "recording_settings": { "format": "mp4", "view": "gallery_view" },
     "automatic_leave_settings": { "waiting_room_timeout_seconds": 600,
       "only_participant_in_meeting_timeout_seconds": 15, "max_uptime_seconds": 14400 },
     "bot_chat_message": { "to": "everyone", "message": "<chat notice>" },
     "metadata": { "wmt_meeting_id": "<id>" } }
   ```
   The meeting row stores `container = "attendee:<bot_id>"`.
3. **Follow it.** Every 3 seconds core reads `GET /bots/{id}` and maps the state:

   | Attendee state | WMT status |
   |---|---|
   | `ready`, `staged`, `joining`, `joined_not_recording` | joining |
   | `waiting_room` | waiting_room (toast: *waiting to be admitted*) |
   | `joined_recording` (and paused / permission-denied variants) | recording |
   | `leaving`, `post_processing` | finalizing |
   | `ended` | → download the recording, then run the pipeline |
   | `fatal_error` | failed (human-readable reason from the last event) |
4. **Stop.** The **Stop** button calls `POST /bots/{id}/leave`. The bot also leaves on its own 15 seconds after it's the only one left, after 10 minutes in the waiting room, or after 4 hours.
5. **Collect.** When the bot ends, core:
   - fetches `GET /bots/{id}/recording` (a presigned S3 URL) and reads the object through Attendee's S3 port into `recording.mp4`;
   - runs `ffmpeg` to make `audio.flac`;
   - reads `participant_events` (speech start/stop → `speakers.jsonl`) and `participants` (→ `roster.json`);
   - starts the pipeline.

**Google Meet rules for the bot:** Attendee joins as an *anonymous guest*, so:
- the host must be in the call;
- **Host controls → Meeting access** must be **Open**, or Google shows *"You can't join this video call"* (`fatal_error / ui_element_not_found`);
- someone must admit the bot from the waiting room.

## Built-in engine (fallback)

With **Settings → Bot engine → Built-in Docker bot**, core runs `docker run wmtbot-<id>` from the `wmt-notetaker-bot` image. That bot:
- can use a **signed-in Google account** (`~/WMT-Notetaker/bot-profile`), which skips the waiting room inside your Workspace;
- writes `status.json`, `meta.json`, `speakers.jsonl` and `roster.json` into the mounted meeting folder;
- respawns up to 2 times when Google refuses a guest;
- offers a live transcript and a noVNC live view.

It's kept for those features. Attendee is the default because its audio capture is reliable.

## Files in a meeting folder

`~/WMT-Notetaker/meetings/<YYYYMMDD-HHMM-title>/`

| File | Written by | Content |
|---|---|---|
| `recording.mp4` | Attendee (copied by core) / built-in bot | 1920×1080 H.264 + AAC |
| `audio.flac` | core (ffmpeg) | 48 kHz mono audio sent to the transcriber |
| `speakers.jsonl` | core / bot | `{"t": ms since recording start, "name": "...", "on": true|false}` per line |
| `roster.json` | core / bot | `[{"name": "...", "host": true}]`, merged into attendees |
| `participant-events.json`, `attendee-bot.json` | core | Raw Attendee data, for debugging |
| `transcript.json` | transcriber | Segments with words, timestamps, speaker, language, engines used |
| `transcript.srt` / `.vtt` / `.txt` | transcriber | Subtitle and plain-text exports |
| `claude.log` | core | Claude Code output for the summary run |
| `status.json`, `meta.json`, `container.log` | built-in bot only | Live status, end result, container log |
| `mic.flac`, `system.flac`, `screen.mp4` | local capture | Separate tracks for *Me* / *Others* |

## Other ways to record

| Mode | Page | Captures | Speakers |
|---|---|---|---|
| **Local capture** | Record → *This computer* | Mic + system audio as two FLAC tracks (PulseAudio / PipeWire), optional screen | *Me* / *Others* |
| **In-person** | Record → *In-person* | Mic (or USB conference mic) | Sarvam diarization: *Speaker 1..N* (rename in UI) |
| **Upload** | Record → *Upload* | Any audio/video file | Diarization |

After capture, all modes go through the same pipeline: transcribe → notes → email.

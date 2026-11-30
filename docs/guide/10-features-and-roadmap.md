# Features & roadmap

Every feature below is explained the same way: what triggers it, what happens step by step, and what you get at the end. The first part covers what Cadence does today. The second part is the future scope.

## Implemented features

### 1. Meeting bot (Google Meet)

1. **Trigger.** You paste a Meet link on **Home** and press **Send bot now**, or the scheduler auto-joins a Google Calendar event (rules: all / hosted / external / off, minus excluded keywords).
2. **Create the bot.** The server calls the Attendee engine (`POST /api/v1/bots`) with the bot name *Cadence Notetaker*, the logo as its camera, 1080p gallery recording and the auto-leave timeouts.
3. **Join.** Attendee starts Chrome inside Docker, opens the Meet link as a guest and asks to join. With meeting access set to *Open* it walks straight in; otherwise the host admits it from the waiting room.
4. **Record.** The bot posts a recording notice in the chat and records the whole Meet window with live captions. The server polls the bot every 3 seconds, and the meeting status updates live: *joining → waiting room → recording*.
5. **Leave.** The bot leaves on **Stop**, 15 seconds after it is alone, after 10 minutes in the waiting room, or after 4 hours.
6. **Hand off.** The server downloads `recording.mp4`, extracts `audio.flac`, saves who spoke when (`speakers.jsonl`) and starts the pipeline.

**You get:** a 1920×1080 recording of the call in `~/WMT-Notetaker/meetings/<id>/`.

### 2. Live Recorder (no bot)

1. **Trigger.** Open **Live Recorder** (or press Ctrl+R) and choose a mode.
2. **Call on this computer.** Your mic and the system audio are recorded as two separate FLAC tracks through PulseAudio / PipeWire. This works with any app: Zoom, Teams, WhatsApp, a phone bridge. The screen can be recorded too.
3. **In-person meeting.** One room or USB conference mic. After the meeting, diarization separates the speakers into *Speaker 1…N*, which you can rename.
4. **Upload.** Import any audio or video file from the All Meetings page.
5. **Hand off.** When you stop, the recording goes through the same pipeline as a bot meeting.

**You get:** transcript and notes for meetings the bot can't join, labelled *Me* / *Others* or by speaker.

### 3. Hybrid transcription

1. **Detect.** Groq turbo listens to three short samples, and the majority language wins.
2. **Route.** English goes to Parakeet v2 (local, free), other European languages to Parakeet v3, Hindi, Gujarati and other Indian languages to Sarvam, and anything else to Groq Whisper.
3. **Mixed speech.** If the samples disagree, or the language is set to *Mixed*, the audio is split into ~2-minute sections and each section is routed on its own.
4. **Fall back.** If an engine fails, the next one takes over (Parakeet → Groq → Whisper, Sarvam → Groq large-v3 → Whisper). *Offline only* mode uses local engines and shows a time estimate first.
5. **Align.** Words get timestamps and are matched to the speaker events from the bot.

**You get:** `transcript.json` plus `.srt`, `.vtt` and `.txt` exports, and a transcript on the meeting page that follows the video.

### 4. AI notes (local Claude Code + MCP)

1. **Trigger.** The transcript finishes, and *Auto summarize* is on (default).
2. **Read.** `claude -p` runs on this computer and reads the meeting through the `wmt-notetaker` MCP server (`get_meeting`, `get_transcript`, `get_participants`).
3. **Write.** Using the chosen template (standard, client call, stand-up, sprint planning, interview), Claude writes the overview, topics with timestamps, decisions, the Minutes of Meeting and action items with owner, due date and the source quote.
4. **Save.** Claude stores them with `save_summary` and `save_action_items`. The meeting title is improved and the status becomes **Ready**.

**You get:** the Summary, MOM and Action items tabs, chapters and key moments on the video, and items on the **Action Items** page across all meetings.

### 5. Recap email (SMTP or Gmail)

1. **Draft.** When notes are ready, Cadence builds an HTML recap (summary, decisions, action items table, MOM) with the transcript attached.
2. **Review.** By default the draft waits on the meeting's **Email** tab. You can edit the recipients, preview it and press **Send recap**. *Send automatically* and *Off* are also available.
3. **Deliver.** Settings → Email → *Send through* picks the route:
   - **SMTP server.** For testing, the local Mailpit inbox (`bun run mail:start`, read at http://127.0.0.1:8025): mail never leaves the computer. For real use, Gmail / Google Workspace or Microsoft 365 with STARTTLS (587) or SSL/TLS (465) and a login. The password is never sent over an unencrypted connection.
   - **Gmail API** through the connected Google account.
4. **Track.** The email shows *Sent*, or *Failed* with the server's reason.

**You get:** every participant receives the notes minutes after the call.

### 6. Calendar, reminders and auto-join

1. **Connect.** Connect Google Calendar (read-only) in Settings.
2. **Sync.** Events sync every 2 minutes and show on **Upcoming** (agenda / week) and **Calendar**.
3. **Decide.** The auto-join rules mark which meetings the bot will join; a per-meeting switch overrides them.
4. **Remind and join.** You get a reminder before the meeting, and the bot is sent shortly before it starts.

### 7. Workspace and search

- **Overview:** health of the bot engine, Google, transcription and Claude Code, plus today's meetings, recent meetings and AI insights.
- **All Meetings:** full-text search across titles, transcripts and notes, filtered by source, date and AI status.
- **Meeting page:** player (video or audio only, speed, chapters), a transcript that follows playback with search and speaker rename, and Export, Re-transcribe and Delete.
- **Ask Claude:** add the MCP server to your own Claude Code (`claude mcp add wmt-notetaker …`) and ask "what did the client decide last week?".

### 8. Desktop apps (Linux and Windows)

1. **Install.** An AppImage or `.deb` on Linux (`bun run linux:dist`), an NSIS `.exe` on Windows.
2. **Start.** The app starts the local server (and the bot) itself and lives in the tray.
3. **Remind.** It shows native reminders before meetings.
4. **Keep awake.** It stops the computer from sleeping while a recording is running.
5. **Connect anywhere.** *Tray → Change server…* points it at a shared team server. For now it shows the website inside its window.

## Future scope

### A. Mobile app for in-person (on-ground) meetings

For client visits, site meetings and meeting rooms where no video call exists.

1. **Trigger.** Tap **Record** in the app, or tap the home-screen widget. A calendar event can pre-fill the title and attendees.
2. **Record on the phone.** It records high-quality audio from the phone's mic or a Bluetooth / USB mic. Recording continues with the screen locked, and you can drop bookmarks ("decision", "action") with one tap.
3. **Offline first.** The recording is saved on the phone. Upload waits for Wi-Fi or mobile data and resumes after a dropped connection.
4. **Upload.** The file goes to your Cadence server (your own computer through the desktop app, or the shared team server), with the location and any whiteboard photos you took.
5. **Process.** It goes through the same pipeline as every other meeting: language routing (English, Hindi, Gujarati, mixed), speaker separation (*Speaker 1…N*) and Claude Code notes.
6. **Back on the phone.** A push notification says *Notes ready*. You can read the summary and action items, rename speakers, tick items done and send the recap email.

**You will get:** notes from on-ground meetings, captured with just a phone.

### B. Desktop app, next version

1. **Native interface** instead of the website in a window, with a small floating recording bar that stays above other apps.
2. **Call detection.** It notices when Zoom, Teams, Meet or WhatsApp starts a call and offers *Record this call* (no bot needed).
3. **Shortcuts.** A global shortcut starts or stops recording and adds a bookmark at the current moment.
4. **macOS build,** signed installers and auto-update on all three platforms.
5. **Offline mode.** Fully local transcription (Parakeet / Whisper) and notes when there is no internet.

### C. Other future features

1. **More meeting platforms.** The bot joins Zoom and Microsoft Teams. The Attendee engine already supports both, so Cadence needs only the routing and settings.
2. **Live notes.** A real-time transcript and draft action items while the meeting is still running.
3. **Integrations.** Action items go to ClickUp or Jira, notes to Slack or Notion, and follow-ups to the CRM, each with owner and due date.
4. **Team server.** One shared bot server and meeting library for the company, with sign-in, per-team access and audit logs.
5. **Ask across meetings in the app.** A chat box on the website ("what did we promise this client in October?") using the same MCP tools.
6. **Privacy controls.** Retention rules per meeting type, redaction of sensitive data in transcripts, and a consent message before recording.
7. **Analytics.** Talk time per person, meeting load per week, and open versus done action items.

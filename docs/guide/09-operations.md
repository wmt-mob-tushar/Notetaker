# Run & operate

## Requirements

- Linux (Ubuntu 22.04+), 16 GB RAM recommended (each live bot uses about 2 GB)
- Docker Engine + Compose v2, with your user in the `docker` group
- Bun 1.3+, ffmpeg, Python 3.10+ (`python3-venv`)
- Claude Code CLI, signed in (`claude login`)
- PulseAudio / PipeWire-Pulse, only for local and in-person recording

## First-time setup

```bash
cd ~/WMT/WorkSpace/Demo/wmt-notetaker
bun run setup                                   # bot engine, transcriber venv, MCP, dashboard build, desktop
nano ~/WMT-Notetaker/.env                        # GROQ_API_KEY=…  SARVAM_API_KEY=…
bun run bot:start                               # builds + starts Attendee (first time ≈ 10–15 min), creates its API key
```

## Daily use

| Task | Command |
|---|---|
| Start the bot engine (if down) | `bun run bot:start` (containers auto-restart after reboot) |
| Start the app | `cd ~/WMT/WorkSpace/Demo/wmt-notetaker && bun run core` → http://localhost:4545 |
| Desktop app with tray instead | `./start_linux.sh` (Linux) · `start_windows.bat` (Windows) |
| Stop the bot engine | `bun run bot:stop` |
| App logs | `tail -f ~/WMT-Notetaker/core.log` |
| Bot logs | `docker logs -f attendee-lab-attendee-worker-local-1` |
| Apply a change to Attendee's code | `docker restart attendee-lab-attendee-worker-local-1` (code is mounted) |
| Rebuild the dashboard after UI edits | `bun run build` |

## Settings

| Group | Settings |
|---|---|
| Bot | Display name (*WMT Notetaker*), waiting-room timeout, leave-when-alone timeout, chat notice |
| Calendar | Auto-join (all / only hosted / only external / off), exclude keywords, reminder minutes, join-before seconds |
| Transcription | Mode (hybrid / cloud / offline), language (auto / mixed / en / hi / gu), offline fallback, vocabulary, auto-transcribe |
| AI notes | Template, auto-summarize |
| Email | Mode (review / auto / off), extra recipients, send through Gmail or SMTP. SMTP: host, port, security (none / STARTTLS 587 / SSL/TLS 465), username, password (or `SMTP_PASS` in the environment), From address and sender name. *Quick setup* fills in the local test inbox, Gmail or Microsoft 365 |
| Accounts | Google connection |

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Status panel: *Bot engine* red | Attendee isn't running. Run `lab/start.sh`; check `docker ps | grep attendee` |
| Meeting fails: *"You can't join this video call"* | The meeting doesn't allow guests. Host controls → **Meeting access: Open**, and the host must be in the call |
| Stuck on *In waiting room* | Nobody admitted **WMT Notetaker**. The bot gives up after the lobby timeout (default 10 min) |
| *Nobody else was in the meeting* | The bot leaves 15 s after everyone else is gone, so it records nothing if it joins an empty call |
| Black band / mirrored logo in the video | The WMT patches are missing. Check `bot/MODIFIED-BY-WMT.md`, then restart the worker |
| *Transcription* red | The transcriber didn't start. See `~/WMT-Notetaker/transcriber.log`; run `server/transcriber/setup.sh` (installs the offline engines and downloads their models, about 3 GB; `--no-models` skips the download); check the API keys in `.env` |
| Notes missing, warning *Summary: …* | `claude` isn't on PATH or isn't signed in. Run `claude login`; see the meeting's `claude.log` |
| Dashboard *not reachable* after reboot | Core isn't auto-started. Run `bun run core` (or use the desktop app) |
| Test email: *refused the connection* (127.0.0.1:1025) | The local test inbox isn't running. Run `bun run mail:start`, then read mail at http://127.0.0.1:8025 |
| Test email: *login over an unencrypted connection is not allowed* | A password is set but Security is *None*. Choose STARTTLS (port 587) or SSL/TLS (port 465) |
| Test email: *SMTP login failed: 535* | Wrong username or password. Gmail and Microsoft 365 need an **app password**, not your normal password |
| Test email: *Authentication Required* (530) | The real server needs a login. Fill in Username and Password |
| Disk filling up | Recordings are ~450 MB per hour, and Attendee keeps its own copy in `bot/lab/data/minio`. Delete old meetings in the UI |

## Hosting the bot on a server

Only the bot engine needs a server. A ready package is in `bot/deploy/`:
- Docker Compose with Attendee app, worker, scheduler, Postgres and Redis;
- an optional Caddy HTTPS proxy that exposes only `/api/v1`;
- `up.sh` for install and update, `backup.sh`, and a README with Supabase integration examples (create bot, verify webhook signatures).

One shared bot server can serve every WMT Notetaker server (each person's PC or a team server):
- On each WMT Notetaker server, set `BOT_URL=https://<bot host>` and `BOT_API_KEY=<deploy/secrets/attendee_api_key>` in `server/.env` or `~/WMT-Notetaker/.env`. The start scripts then skip the local Docker bot.
- The bot does not push recordings: a server on someone's PC is usually not reachable from the internet. When a bot ends, the WMT Notetaker server downloads the MP4 from the presigned URL the bot returns, so the bot's recording storage (Supabase Storage or another S3) must be reachable from the WMT Notetaker servers.

| Server size | Parallel meetings |
|---|---|
| 4 vCPU / 8 GB | ~2 |
| 8 vCPU / 16 GB | 4–5 |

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
bun run setup                                   # transcriber venv, MCP, dashboard build, desktop, built-in bot image
nano ~/WMT-Notetaker/.env                        # GROQ_API_KEY=…  SARVAM_API_KEY=…
cd ../bot-lab/attendee/lab && ./start.sh         # builds + starts Attendee (first time ≈ 10–15 min), creates its API key
```

## Daily use

| Task | Command |
|---|---|
| Start the bot engine (if down) | `~/WMT/WorkSpace/Demo/bot-lab/attendee/lab/start.sh` (containers auto-restart after reboot) |
| Start the app | `cd ~/WMT/WorkSpace/Demo/wmt-notetaker && bun run core` → http://localhost:4545 |
| Desktop app with tray instead | `bun run desktop` |
| Stop the bot engine | `bot-lab/attendee/lab/stop.sh` |
| App logs | `tail -f ~/WMT-Notetaker/core.log` |
| Bot logs | `docker logs -f attendee-lab-attendee-worker-local-1` |
| Apply a change to Attendee's code | `docker restart attendee-lab-attendee-worker-local-1` (code is mounted) |
| Rebuild the dashboard after UI edits | `bun run build` |

## Settings

| Group | Settings |
|---|---|
| Bot | Display name (*WMT Notetaker*), **Bot engine** (Attendee / Built-in), video quality, waiting-room timeout, leave-when-alone timeout, chat notice |
| Calendar | Auto-join (all / only hosted / only external / off), exclude keywords, reminder minutes, join-before seconds, invite the bot account |
| Transcription | Mode (hybrid / cloud / offline), language (auto / mixed / en / hi / gu), offline fallback, vocabulary, auto-transcribe |
| AI notes | Template, auto-summarize |
| Email | Mode (review / auto / off), extra recipients |
| Accounts | Google connection, built-in bot's Google account |

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Status panel: *Bot engine* red | Attendee isn't running. Run `lab/start.sh`; check `docker ps | grep attendee` |
| Meeting fails: *"You can't join this video call"* | The meeting doesn't allow guests. Host controls → **Meeting access: Open**, and the host must be in the call |
| Stuck on *In waiting room* | Nobody admitted **WMT Notetaker**. The bot gives up after the lobby timeout (default 10 min) |
| *Nobody else was in the meeting* | The bot leaves 15 s after everyone else is gone, so it records nothing if it joins an empty call |
| Black band / mirrored logo in the video | The WMT patches are missing. Check `bot-lab/attendee/MODIFIED-BY-WMT.md`, then restart the worker |
| *Transcription* red | The transcriber didn't start. See `~/WMT-Notetaker/transcriber.log`; run `transcriber/setup.sh`; check the API keys in `.env` |
| Notes missing, warning *Summary: …* | `claude` isn't on PATH or isn't signed in. Run `claude login`; see the meeting's `claude.log` |
| Dashboard *not reachable* after reboot | Core isn't auto-started. Run `bun run core` (or use the desktop app) |
| Disk filling up | Recordings are ~450 MB per hour, and Attendee keeps its own copy in `bot-lab/attendee/lab/data/minio`. Delete old meetings in the UI |

## Hosting the bot on a server

Only the bot engine needs a server. A ready package is in `bot-lab/attendee/deploy/`:
- Docker Compose with Attendee app, worker, scheduler, Postgres and Redis;
- an optional Caddy HTTPS proxy that exposes only `/api/v1`;
- `up.sh` for install and update, `backup.sh`, and a README with Supabase integration examples (create bot, verify webhook signatures).

| Server size | Parallel meetings |
|---|---|
| 4 vCPU / 8 GB | ~2 |
| 8 vCPU / 16 GB | 4–5 |

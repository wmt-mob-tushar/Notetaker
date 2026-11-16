# API & data

Core listens on **http://127.0.0.1:4545**. It has no login, because it only binds to localhost. The dashboard, desktop shell and scripts all use this API.

## REST endpoints

| Method & path | Purpose |
|---|---|
| `GET /api/state` | Everything the shell needs: settings, bot engine status (`attendee`, `docker`), STT engines, Claude, Google, active bots, templates |
| `PUT /api/settings` | Update settings (partial) |
| `GET /api/meetings` | Latest 200 meetings, or full-text search with `?q=` (with highlighted snippets) |
| `POST /api/meetings` | `{url, title}`: create a meeting and send the bot |
| `POST /api/meetings/host` | Built-in bot creates a new Meet and hosts it |
| `GET /api/meetings/:id` | Meeting with transcript, summary, action items, email |
| `PATCH /api/meetings/:id` | `{title}` rename the meeting · `{renameSpeaker:{from,to}}` rename a speaker everywhere |
| `DELETE /api/meetings/:id` | Delete the meeting and its folder |
| `GET /api/meetings/:id/live` | Live transcript lines (built-in bot) |
| `POST /api/meetings/:id/stop` | Stop the bot (Attendee `/leave`) or the local capture |
| `POST /api/meetings/:id/retry` | Re-send the bot, or re-run the pipeline |
| `POST /api/meetings/:id/retranscribe` | `{mode, language}`: transcribe again |
| `POST /api/meetings/:id/summarize` | `{template}`: regenerate notes |
| `POST /api/meetings/:id/email` · `/email/send` | Build the draft · send it (`{recipients}`) |
| `GET /api/meetings/:id/estimate` | STT time estimate per engine |
| `GET /api/meetings/:id/files/<name>` | Stream a file from the meeting folder (`?download`) |
| `GET /api/action-items` · `PATCH /api/action-items/:id` | List · mark done / edit |
| `GET /api/calendar/events` · `POST /api/calendar/sync` | Upcoming events · force a sync |
| `POST /api/calendar/events/:id/auto-join` · `/join-now` | Toggle auto-join · send the bot now |
| `GET /api/auth/google/start` · `/callback` · `POST /disconnect` | Google OAuth |
| `POST /api/bot/login/start` · `/stop`, `GET`/`DELETE /api/bot/account` | Built-in bot's Google account sign-in |
| `GET /api/capture/devices` · `POST /api/capture/start` · `/stop` | Local / in-person recording |
| `POST /api/upload` | Upload an audio/video file as a meeting |
| `GET /api/estimate` | STT estimate for a duration |

## Live events (SSE)

`GET /api/events` is a Server-Sent Events stream. The dashboard refreshes on these events:

| Event | Payload | When |
|---|---|---|
| `meeting` | `{id}` | Any change to a meeting row |
| `progress` | `{id, progress, eta, message}` | Transcription progress |
| `toast` | `{kind, text, meetingId?}` | User-facing notices |
| `reminder` | `{eventId, title, start, meetingUrl, autoJoin, text}` | N minutes before a calendar meeting |
| `calendar` | — | Calendar synced |
| `capture` | state | Local recording started/stopped |
| `live` | `{id, line}` | Live transcript line |
| `botLogin` | account info | Bot account sign-in finished |

## Database

`~/WMT-Notetaker/notetaker.sqlite` (WAL mode, foreign keys on):

<!-- diagram:db -->

| Table | Key columns |
|---|---|
| `meetings` | `id`, `title`, `source` (bot/local/inperson/upload), `platform`, `meeting_url`, `status`, `status_detail`, `error`, `started_at`, `ended_at`, `duration_sec`, `dir`, `video_file`, `audio_file`, `language`, `engines`, `warnings`, `attendees` (JSON), `container` (`attendee:<bot_id>` or `wmtbot-<id>`), `stt_job`, `stt_progress`, `stt_eta` |
| `transcripts` | `meeting_id` → full `json`, plain `text`, `speakers` |
| `summaries` | `meeting_id`, `template`, `overview`, `key_points`, `decisions`, `topics`, `mom`, `next_steps`, `sentiment`, `model` |
| `action_items` | `id`, `meeting_id`, `task`, `owner`, `due`, `quote_ts`, `priority`, `done` |
| `calendar_events` | `id`, `title`, `start`, `end`, `meeting_url`, `platform`, `is_organizer`, `attendees`, `auto_join`, `meeting_id`, `reminded` |
| `emails` | `meeting_id`, `subject`, `html`, `recipients`, `status`, `sent_at`, `error` |
| `settings` | `key` → JSON `value` |
| `search_fts` | FTS5 index over titles and transcripts |

## Attendee API used by core

Base `http://127.0.0.1:5120/api/v1`, header `Authorization: Token <bot-lab/attendee/lab/.api_key>`.

| Call | Used for |
|---|---|
| `POST /bots` | Send WMT Notetaker into a meeting |
| `GET /bots?page_size=1` | Health check (status panel) |
| `GET /bots/{id}` | State + events (every 3 s) |
| `POST /bots/{id}/leave` | Stop |
| `GET /bots/{id}/recording` | Presigned URL + `start_timestamp_ms` |
| `GET /bots/{id}/participants` | Roster |
| `GET /bots/{id}/participant_events` | Join/leave and speech start/stop timeline |

Full reference: https://docs.attendee.dev/

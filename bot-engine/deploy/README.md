# WMT meeting-bot server

This server hosts only the bot engine. The notetaker app (DB, transcripts, notes, UI) lives on Supabase.
Supabase calls this server's API to send "WMT Notetaker" into a meeting. The bot records the call,
uploads the MP4 straight into Supabase Storage, and posts webhooks back to Supabase.

```
Supabase (edge function) ──HTTPS /api/v1──▶ caddy ─▶ attendee-app ─▶ redis ─▶ attendee-worker (Chrome bot in the Meet)
          ▲                                                                       │
          └──────────── webhooks (bot.state_change …) ◀───────────────────────────┤
          └──────────── MP4 in Storage bucket "recordings" ◀──── S3 upload ───────┘
```

## Tech stack

| Layer | What | Version |
|---|---|---|
| Bot engine | Attendee (ELv2, self-hosted) + WMT patches (see `../MODIFIED-BY-WMT.md`) | this folder |
| API | Django + Django REST Framework, served by gunicorn | Python 3.10 (Ubuntu 22.04 image) |
| Bot runner | Celery worker → headful Google Chrome on Xvfb, PulseAudio, ffmpeg (x11grab + audio → MP4 1080p H.264/AAC) | Chrome 134 + ChromeDriver (pinned in `../Dockerfile`) |
| Scheduler | `manage.py run_scheduler` | — |
| Database | PostgreSQL (Attendee's own state only) | 15.3-alpine |
| Queue | Redis | 7-alpine |
| Recording storage | Supabase Storage via its S3 API (recommended) **or** local versitygw | versitygw 1.10.0 |
| HTTPS | Caddy, automatic Let's Encrypt, exposes only `/api/v1/*` | 2.8.4 |
| Runtime | Docker Engine + Docker Compose v2 | Docker 24+ |

## Server requirements

| | Minimum (2 meetings at once) | Recommended (4–5 at once) |
|---|---|---|
| CPU | 4 vCPU x86-64 (amd64 only, the image is `linux/amd64`) | 8 vCPU |
| RAM | 8 GB | 16 GB |
| Disk | 40 GB SSD (6 GB image + logs + temp recordings) | 80 GB SSD (+ ~450 MB per recorded hour if `STORAGE=local`) |
| OS | Ubuntu 22.04/24.04 or Debian 12 | same |
| Network | Outbound HTTPS to Google Meet, Supabase. Inbound 80/443 only if Supabase must reach the API (see below) | stable uplink ≥ 20 Mbps |

Each bot uses about 1.5–2 vCPU and 2 GB RAM while it records, because it runs Chrome and ffmpeg encoding 1080p.
Set `MAX_PARALLEL_BOTS` to what the box can carry.

## Install

```bash
# 1. Docker
curl -fsSL https://get.docker.com | sh && sudo usermod -aG docker $USER   # log out/in once

# 2. Copy the Attendee folder (with WMT patches) to the server, e.g. /opt/wmt-bot/attendee
rsync -a --exclude data --exclude lab/data wmt-notetaker/bot-engine/ server:/opt/wmt-bot/attendee/

# 3. Configure + start
cd /opt/wmt-bot/attendee/deploy
./up.sh                 # first run creates .env, then stops
nano .env               # API_DOMAIN, storage settings (below), MAX_PARALLEL_BOTS
./up.sh --https         # builds, migrates, creates API key + webhook secret, starts everything
```

`up.sh` is also the update command. After you pull or change the Attendee code, run it again.
Secrets end up in `deploy/secrets/` (mode 600):
- `attendee_api_key`: send it as `Authorization: Token <key>`.
- `webhook_secret`: base64, used to verify webhook signatures.

Put both into Supabase as Edge Function secrets, for example `ATTENDEE_API_KEY` and `ATTENDEE_WEBHOOK_SECRET`.

### Storage: Supabase (recommended)
1. Supabase dashboard → Storage → create a **private** bucket `recordings`.
2. Storage → Settings → **S3 Connection** → enable it. Copy the endpoint (`https://<ref>.supabase.co/storage/v1/s3`) and region, then create an access key pair.
3. In `.env`, set `STORAGE=supabase`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET=recordings`, `S3_ACCESS_KEY` and `S3_SECRET_KEY`.

### Storage: local (alternative)
Set `STORAGE=local`. Recordings stay in `data/s3/`, and `up.sh` generates the S3 keys.
With this option, Supabase can only download recordings if `S3_ENDPOINT` is reachable from the internet, so local storage suits a LAN-only setup.

### Making the API reachable from Supabase
Supabase Edge Functions run in Supabase's cloud, so they must reach this server over HTTPS. Pick one:
- **Domain + port forward (built in).** Point a DNS A record `API_DOMAIN` at the office public IP and forward 80/443 to this server, then run `./up.sh --https`. Caddy gets the certificate, serves only `/api/v1/*`, and returns 404 for everything else, so Attendee's sign-up/admin UI is never exposed.
- **Tunnel, no open ports.** Run Cloudflare Tunnel or Tailscale Funnel on the host and point it at `127.0.0.1:8000`. Use plain `./up.sh` without `--https`. Restrict the tunnel to `/api/v1/*` the same way.

Every API call needs the API key, so keep `deploy/secrets/` private and rotate the key if it leaks.
To rotate, delete `secrets/attendee_api_key` and run `./up.sh`.

## Using it from Supabase

**Send the bot** (Edge Function, Deno):
```ts
const res = await fetch(`https://${Deno.env.get("BOT_API_DOMAIN")}/api/v1/bots`, {
  method: "POST",
  headers: { Authorization: `Token ${Deno.env.get("ATTENDEE_API_KEY")}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    meeting_url: "https://meet.google.com/abc-defg-hij",
    bot_name: "WMT Notetaker",
    bot_image: { type: "image/jpeg", data: WMT_LOGO_BASE64 },          // 1280x720 logo frame
    recording_settings: { format: "mp4", view: "gallery_view" },
    automatic_leave_settings: { waiting_room_timeout_seconds: 600, only_participant_in_meeting_timeout_seconds: 15 },
    bot_chat_message: { to: "everyone", message: "WMT Notetaker is recording this meeting for notes." },  // no emoji
    metadata: { meeting_id: "<your supabase row id>" },               // comes back in every webhook
    webhooks: [{ url: "https://<ref>.supabase.co/functions/v1/bot-webhook",
                 triggers: ["bot.state_change", "participant_events.join_leave", "participant_events.speech_start_stop"] }],
  }),
});
const bot = await res.json();   // bot.id → store it on the meeting row
```

**Webhook receiver.** Attendee signs each body with `X-Webhook-Signature`, which is base64 HMAC-SHA256 over JSON with sorted keys and no spaces:
```ts
const canon = (v: any): any => Array.isArray(v) ? v.map(canon)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
const body = await req.json();
const key = await crypto.subtle.importKey("raw", Uint8Array.from(atob(Deno.env.get("ATTENDEE_WEBHOOK_SECRET")!), c => c.charCodeAt(0)),
  { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(JSON.stringify(canon(body))));
if (btoa(String.fromCharCode(...new Uint8Array(mac))) !== req.headers.get("X-Webhook-Signature")) return new Response("bad sig", { status: 401 });
// body = { idempotency_key, bot_id, bot_metadata, trigger, data }
// trigger "bot.state_change": data.new_state = joining | waiting_room | joined_recording | leaving | post_processing | ended | fatal_error
//   ended → GET /api/v1/bots/{bot_id}/recording → { url (presigned), start_timestamp_ms }
//           With Supabase storage the MP4 is already in the "recordings" bucket.
//   fatal_error → data.event_sub_type tells why (ui_element_not_found = Meet blocked the guest, etc.)
```

**Other calls:**
- `POST /bots/{id}/leave` stops the bot.
- `GET /bots/{id}` returns the state and events.
- `GET /bots/{id}/participants` returns the roster.
- `GET /bots/{id}/participant_events` returns who spoke when. `speech_start`/`speech_stop` carry `timestamp_ms`; subtract the recording's `start_timestamp_ms` to line them up with the MP4.
- Full reference: https://docs.attendee.dev/

## Operations

| Task | Command |
|---|---|
| Status | `docker compose ps` |
| Live bot logs | `docker compose logs -f attendee-worker` |
| Restart after a code patch | `docker compose build attendee-app && docker compose up -d` (or just `./up.sh`) |
| Stop everything | `docker compose down` (data in `./data` is kept) |
| Backup (cron nightly) | `./backup.sh /mnt/backup` (Attendee DB + `.env` + secrets, 14 days kept) |
| Auto-start on boot | already covered: `restart: unless-stopped` + `systemctl enable docker` |

## Things to know
- **Bot join behaviour.** The bot joins Google Meet as an anonymous guest. The host must be in the call, and Host controls → Meeting access must be **Open**; otherwise Google shows "You can't join this video call" and you get `fatal_error` / `ui_element_not_found`.
- **Licence.** Attendee is Elastic License 2.0: free to self-host for WMT's own use, but not allowed to be offered to other companies as a hosted bot service.
- **WMT patches** (`../MODIFIED-BY-WMT.md`):
  - recording fills the frame;
  - bot logo isn't mirrored;
  - captions are off, so there's no empty band;
  - fatal errors end cleanly instead of trying to restart a Kubernetes pod.
- **Not covered here:** live transcript, summaries and email belong to the Supabase side.

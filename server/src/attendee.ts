// Bot engine: the WMT Notetaker bot is its own project (bot/, an Attendee stack). The server reaches it by URL:
// BOT_URL (default http://127.0.0.1:5120, the local bot/lab stack) with BOT_API_KEY, so the bot can also be one
// shared bot server that many WMT Notetaker servers use. Attendee consumes every remote WebRTC audio track itself,
// so Meet audio is always decoded and recorded.
// We keep our identity: bot name from Settings and the WMT logo as the bot's camera.
// After the call: MP4 is copied from Attendee's S3 into the meeting folder, audio.flac is extracted,
// speakers.jsonl / roster.json are written from Attendee's participant data, then our pipeline runs.
import fs from "node:fs";
import path from "node:path";
import { S3Client } from "bun";
import { ROOT, REPO_ROOT } from "./config.ts";
import { getMeeting, getSettings, updateMeeting } from "./db.ts";
import { emit, log } from "./events.ts";

// BOT_* names are current; the ATTENDEE_* names are still read so older .env files keep working.
const LAB = process.env.BOT_LAB || process.env.ATTENDEE_LAB || path.join(REPO_ROOT, "bot/lab");
export const ATTENDEE_URL = (process.env.BOT_URL || process.env.ATTENDEE_URL || "http://127.0.0.1:5120").replace(/\/$/, "");
const S3_ENDPOINT = process.env.BOT_S3_URL || process.env.ATTENDEE_S3 || "http://127.0.0.1:5121";
const LOCAL_BOT = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(ATTENDEE_URL);
const LOGO = path.join(ROOT, "assets/bot-camera.jpg");
const PREFIX = "attendee:";

const running = new Map<string, { timer: Timer; botId: string; last: string; busy: boolean }>();

function apiKey() {
  const env = process.env.BOT_API_KEY || process.env.ATTENDEE_API_KEY;
  if (env) return env;
  // Server deploy: the Attendee bootstrap writes the key into a shared volume.
  try { return fs.readFileSync(process.env.ATTENDEE_API_KEY_FILE || path.join(LAB, ".api_key"), "utf8").trim(); } catch { return ""; }
}

function s3Creds() {
  const key = process.env.BOT_S3_ACCESS_KEY || process.env.ATTENDEE_S3_ACCESS_KEY;
  if (key) return { accessKeyId: key, secretAccessKey: process.env.BOT_S3_SECRET_KEY || process.env.ATTENDEE_S3_SECRET_KEY || "" };
  const env: Record<string, string> = {};
  try {
    for (const l of fs.readFileSync(path.join(LAB, "minio.env"), "utf8").split("\n")) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(l);
      if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
    }
  } catch {}
  return { accessKeyId: env.MINIO_ROOT_USER || "", secretAccessKey: env.MINIO_ROOT_PASSWORD || "" };
}

async function api(method: string, p: string, body?: unknown) {
  const r = await fetch(`${ATTENDEE_URL}/api/v1${p}`, {
    method, headers: { Authorization: `Token ${apiKey()}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new Error(`Attendee ${method} ${p} → ${r.status}: ${typeof data === "string" ? data.slice(0, 200) : JSON.stringify(data).slice(0, 300)}`);
  return data;
}

async function all(p: string) {
  const out: any[] = [];
  let url: string | null = p;
  while (url) {
    const d: any = await api("GET", url);
    out.push(...(d?.results || []));
    url = d?.next ? d.next.replace(/^.*\/api\/v1/, "") : null;
  }
  return out;
}

export async function attendeeStatus() {
  if (!apiKey()) return { ok: false, reason: LOCAL_BOT ? `No bot API key (set BOT_API_KEY, or start the local bot: bot/lab/start.sh, which writes ${path.join(LAB, ".api_key")})` : `No bot API key for ${ATTENDEE_URL} (set BOT_API_KEY)` };
  try { await api("GET", "/bots?page_size=1"); return { ok: true, reason: "" }; }
  catch (e: any) {
    const hint = LOCAL_BOT ? "start the local bot: bot/lab/start.sh" : "check BOT_URL and BOT_API_KEY";
    return { ok: false, reason: `Bot not reachable at ${ATTENDEE_URL} — ${hint} (${String(e?.message || e).slice(0, 120)})` };
  }
}

export const isAttendeeMeeting = (m: any) => typeof m?.container === "string" && m.container.startsWith(PREFIX);
export const activeAttendeeBots = () => [...running.keys()];

export async function startAttendeeBot(meetingId: string) {
  const m = getMeeting(meetingId);
  if (!m) throw new Error("meeting not found");
  if (running.has(meetingId)) return;
  const s = getSettings();
  const st = await attendeeStatus();
  if (!st.ok) {
    updateMeeting(meetingId, { status: "failed", error: st.reason });
    emit("meeting", { id: meetingId });
    return;
  }
  const body: any = {
    meeting_url: m.meeting_url,
    bot_name: s.botName || "Cadence Notetaker",
    recording_settings: { format: "mp4", view: "gallery_view" },
    automatic_leave_settings: {
      waiting_room_timeout_seconds: s.lobbyTimeoutSec || 600,
      only_participant_in_meeting_timeout_seconds: Math.max(10, s.everyoneLeftSec ?? 15),
      max_uptime_seconds: 4 * 3600,
    },
    metadata: { wmt_meeting_id: meetingId },
  };
  try { body.bot_image = { type: "image/jpeg", data: fs.readFileSync(LOGO).toString("base64") }; }
  catch { log("attendee: logo missing, joining without camera image", LOGO); }
  // Attendee: "Does not support emojis currently".
  const notice = (s.chatNotice || "").replace(/\p{Extended_Pictographic}|️/gu, "").trim();
  if (notice) body.bot_chat_message = { to: "everyone", message: notice };

  let bot: any;
  try { bot = await api("POST", "/bots", body); }
  catch (e: any) {
    updateMeeting(meetingId, { status: "failed", error: String(e?.message || e) });
    emit("meeting", { id: meetingId });
    return;
  }
  updateMeeting(meetingId, { status: "joining", status_detail: "Attendee engine", container: PREFIX + bot.id, started_at: Date.now(), error: null });
  emit("meeting", { id: meetingId });
  log("attendee bot created", meetingId, bot.id);
  track(meetingId, bot.id);
}

function track(meetingId: string, botId: string) {
  const st = { botId, last: "", busy: false, timer: setInterval(() => poll(meetingId), 3000) };
  running.set(meetingId, st);
}

const STATUS: Record<string, string> = {
  ready: "joining", staged: "joining", scheduled: "joining", joining: "joining", joined_not_recording: "joining",
  waiting_room: "waiting_room", joined_recording: "recording", joined_recording_paused: "recording",
  joined_recording_permission_denied: "recording", leaving: "finalizing", post_processing: "finalizing",
};

async function poll(meetingId: string) {
  const st = running.get(meetingId);
  if (!st || st.busy) return;
  st.busy = true;
  try {
    const m = getMeeting(meetingId);
    if (!m) { clearInterval(st.timer); running.delete(meetingId); return; }
    const bot = await api("GET", `/bots/${st.botId}`);
    const state: string = bot.state;
    if (state !== st.last) {
      st.last = state;
      log("attendee", meetingId, st.botId, state);
      if (STATUS[state]) {
        updateMeeting(meetingId, { status: STATUS[state], status_detail: state === "joined_not_recording" ? "in the call, starting recording" : null });
        emit("meeting", { id: meetingId });
        if (state === "waiting_room") emit("toast", { kind: "info", text: `${getSettings().botName} is waiting to be admitted to “${m.title}”` });
      }
    }
    if (state === "fatal_error" || state === "ended" || state === "data_deleted") {
      clearInterval(st.timer);
      running.delete(meetingId);
      await finish(meetingId, st.botId, bot);
    }
  } catch (e: any) {
    log("attendee poll error", meetingId, String(e?.message || e));
  } finally { st.busy = false; }
}

function reasonOf(bot: any) {
  const evs: any[] = bot.events || [];
  const fatal = [...evs].reverse().find(e => e.type === "fatal_error" || e.type === "could_not_join_meeting") || [...evs].reverse().find(e => e.sub_type);
  const sub = fatal?.sub_type || "";
  const map: Record<string, string> = {
    meeting_not_found: "The meeting link is invalid or has expired.",
    request_to_join_denied: "The host denied the join request.",
    waiting_room_timeout_exceeded: "Nobody admitted the bot from the waiting room.",
    meeting_not_started_waiting_for_host: "The host never started the meeting.",
    leave_requested_before_bot_joined: "Stopped before the bot got in.",
    meeting_ended_before_bot_joined: "The meeting ended before the bot got in.",
    blocked_by_captcha: "Google showed a captcha (bot detection).",
    auto_leave_only_participant_in_meeting: "Nobody else was in the meeting, so the bot left without recording.",
    ui_element_not_found: "Google showed “You can't join this video call” — set Host controls → Meeting access to Open, and make sure the host is in the call.",
    fatal_error_ui_element_not_found: "Google showed “You can't join this video call” — set Host controls → Meeting access to Open, and make sure the host is in the call.",
    login_required: "This meeting only allows signed-in Google users.",
  };
  return map[sub] || (fatal ? `${fatal.type}${sub ? ` (${sub})` : ""}` : "the bot ended without a recording");
}

/** The bot does not push recordings: a server on someone's PC is usually not reachable from the bot server,
 *  so when a bot has ended the server fetches the MP4 itself. */
async function downloadRecording(recUrl: string, video: string) {
  const creds = s3Creds();
  if (LOCAL_BOT && creds.accessKeyId) {
    // Local bot/lab stack: the presigned URL points at the docker-internal host (minio:9000); read the same
    // object through the published S3 port instead.
    const u = new URL(recUrl);
    const [bucket, ...keyParts] = u.pathname.replace(/^\//, "").split("/");
    const s3 = new S3Client({ ...creds, endpoint: S3_ENDPOINT, bucket, region: "us-east-1" });
    await Bun.write(video, s3.file(decodeURIComponent(keyParts.join("/"))));
    return;
  }
  // Shared bot server: its recording storage (S3 / Supabase Storage) hands out a presigned URL that must be reachable from here.
  const r = await fetch(recUrl, { signal: AbortSignal.timeout(30 * 60_000) });
  if (!r.ok) throw new Error(`recording URL returned ${r.status}`);
  await Bun.write(video, r);
}

async function finish(meetingId: string, botId: string, bot: any) {
  const m = getMeeting(meetingId)!;
  fs.mkdirSync(m.dir, { recursive: true });
  fs.writeFileSync(path.join(m.dir, "attendee-bot.json"), JSON.stringify(bot, null, 2));
  let rec: any = null;
  try { rec = await api("GET", `/bots/${botId}/recording`); } catch {}
  if (!rec?.url) {
    const err = reasonOf(bot);
    updateMeeting(meetingId, { status: "failed", error: err, container: null, ended_at: Date.now() });
    emit("meeting", { id: meetingId });
    emit("toast", { kind: "error", text: `Bot couldn't record “${m.title}”: ${err}` });
    return;
  }
  updateMeeting(meetingId, { status: "finalizing", status_detail: "Downloading recording" });
  emit("meeting", { id: meetingId });

  const video = path.join(m.dir, "recording.mp4");
  try { await downloadRecording(rec.url, video); }
  catch (e: any) {
    updateMeeting(meetingId, { status: "failed", error: `Could not download the recording from the bot: ${e?.message || e}`, container: null });
    emit("meeting", { id: meetingId });
    return;
  }

  if (fs.statSync(video).size < 2048) {   // an empty file: the bot never got into the call (still waiting to be admitted when stopped), so there is nothing to transcribe
    const joined = (bot.events || []).some((e: any) => e.type === "bot_joined_meeting" || e.type === "bot_recording_permission_granted");
    updateMeeting(meetingId, { status: "failed", error: joined ? "The recording came out empty." : "The bot was stopped before it was let into the meeting, so nothing was recorded. Admit “" + (getSettings().botName || "Cadence Notetaker") + "” from the waiting room and give it more time.", container: null, ended_at: Date.now() });
    emit("meeting", { id: meetingId });
    return;
  }

  const ff = Bun.spawn(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", video, "-vn", "-ac", "1", "-ar", "48000", "-c:a", "flac", path.join(m.dir, "audio.flac")], { stdout: "ignore", stderr: "pipe" });
  const ffErr = await new Response(ff.stderr).text();
  const audioOk = (await ff.exited) === 0;
  if (!audioOk) log("attendee: audio extract failed", meetingId, ffErr.slice(0, 300));
  const probe = Bun.spawn(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video], { stdout: "pipe" });
  const durationSec = Math.round(Number((await new Response(probe.stdout).text()).trim()) || 0);

  // Speaker timeline + roster in our format: {t: ms since recording start, name, on}.
  const start = Number(rec.start_timestamp_ms) || 0;
  try {
    const evs = await all(`/bots/${botId}/participant_events`);
    const rows = evs.filter(e => e.event_type === "speech_start" || e.event_type === "speech_stop")
      .map(e => ({ t: Math.max(0, e.timestamp_ms - start), name: e.participant_name, on: e.event_type === "speech_start" }))
      .sort((a, b) => a.t - b.t);
    if (rows.length) fs.writeFileSync(path.join(m.dir, "speakers.jsonl"), rows.map(r => JSON.stringify(r)).join("\n") + "\n");
    fs.writeFileSync(path.join(m.dir, "participant-events.json"), JSON.stringify(evs, null, 2));
  } catch (e) { log("attendee: participant events failed", meetingId, String(e)); }
  try {
    const ps = await all(`/bots/${botId}/participants`);
    const botName = getSettings().botName;
    const roster = [...new Map(ps.filter(p => p.name && p.name !== botName).map(p => [p.name, { name: p.name, host: !!p.is_host }])).values()];
    fs.writeFileSync(path.join(m.dir, "roster.json"), JSON.stringify(roster, null, 2));
  } catch (e) { log("attendee: participants failed", meetingId, String(e)); }
  try {   // Meet chat: kept for the recap, and people can type their email there to get the notes
    const botName = getSettings().botName;
    const msgs = (await all(`/bots/${botId}/chat_messages`))
      .filter(c => c.text && c.sender_name !== botName)
      .map(c => ({ t: Math.max(0, (Number(c.timestamp_ms) || 0) - start), name: c.sender_name || "", text: String(c.text) }))
      .sort((a, b) => a.t - b.t);
    fs.writeFileSync(path.join(m.dir, "chat.json"), JSON.stringify(msgs, null, 2));
  } catch (e) { log("attendee: chat messages failed", meetingId, String(e)); }

  const left =(bot.events || []).find((e: any) => e.type === "left_meeting");
  updateMeeting(meetingId, {
    status: "finalizing", status_detail: null, container: null,
    ended_at: left ? Date.parse(left.created_at) : Date.now(),
    duration_sec: durationSec, video_file: "recording.mp4", audio_file: audioOk ? "audio.flac" : null,
  });
  emit("meeting", { id: meetingId });
  log("attendee recording saved", meetingId, durationSec, "s");
  const { afterCapture } = await import("./pipeline.ts");
  afterCapture(meetingId);
}

export async function stopAttendeeBot(meetingId: string) {
  const m = getMeeting(meetingId);
  const botId = running.get(meetingId)?.botId || (isAttendeeMeeting(m) ? m!.container.slice(PREFIX.length) : null);
  if (!botId) return false;
  log("attendee stop requested", meetingId, botId);
  try { await api("POST", `/bots/${botId}/leave`); }
  catch (e: any) { log("attendee leave failed", meetingId, String(e?.message || e)); }
  if (!running.has(meetingId)) track(meetingId, botId);
  return true;
}

/** After a server restart, follow Attendee bots that were still active. */
export function recoverAttendeeBots(rows: any[]) {
  for (const m of rows) if (isAttendeeMeeting(m) && !running.has(m.id)) track(m.id, m.container.slice(PREFIX.length));
}

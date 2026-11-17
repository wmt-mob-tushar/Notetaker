// Runs one bot container per meeting and follows it via the mounted status.json + docker state.
import fs from "node:fs";
import path from "node:path";
import { BOT_IMAGE, PROFILES, DATA } from "./config.ts";
import { getMeeting, getSettings, updateMeeting } from "./db.ts";
import { emit, log } from "./events.ts";
import { startLive, stopLive } from "./live.ts";
import { activeAttendeeBots, isAttendeeMeeting, recoverAttendeeBots, startAttendeeBot, stopAttendeeBot } from "./attendee.ts";

const running = new Map<string, { timer: Timer; lastStatus: string; profileCopy?: string; startedAt?: number }>();
// Google refuses anonymous guest knocks in runs; a brand-new bot a little later usually gets in
// (Vexa's meet_respawn, Apache-2.0). At most 3 bots per meeting, none later than 15 min after the first.
const RESPAWN_DELAYS_S = [30, 60];
const RESPAWN_WINDOW_MS = 15 * 60_000;
const respawn = new Map<string, { first: number; count: number; timer?: Timer; stopped?: boolean }>();
let loginContainer: string | null = null;

async function sh(args: string[]) {
  const p = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  const code = await p.exited;
  return { code, out: out.trim(), err: err.trim() };
}

export async function dockerStatus() {
  const info = await sh(["docker", "info", "--format", "{{.ServerVersion}}"]).catch(() => ({ code: 1, out: "", err: "docker not found" }));
  if (info.code !== 0) return { docker: false, image: false, reason: info.err.split("\n")[0] };
  const img = await sh(["docker", "image", "inspect", BOT_IMAGE, "--format", "{{.Id}}"]);
  return { docker: true, image: img.code === 0, reason: img.code === 0 ? "" : `image ${BOT_IMAGE} not built (bun run bot:build)` };
}

async function vncPort(name: string) {
  const r = await sh(["docker", "port", name, "6080/tcp"]);
  const m = /:(\d+)\s*$/m.exec(r.out);
  return m ? Number(m[1]) : null;
}

export function activeBots() { return [...running.keys(), ...activeAttendeeBots()]; }

/** Start the WMT Notetaker bot for a meeting row (status must be scheduled/joining). */
export async function startBot(meetingId: string) {
  const m = getMeeting(meetingId);
  if (!m) throw new Error("meeting not found");
  if (running.has(meetingId)) return;
  const s = getSettings();
  if ((s.botEngine || "attendee") === "attendee") return startAttendeeBot(meetingId);
  const ds = await dockerStatus();
  if (!ds.docker || !ds.image) {
    updateMeeting(meetingId, { status: "failed", error: ds.reason || "Docker unavailable" });
    emit("meeting", { id: meetingId });
    return;
  }
  const name = `wmtbot-${meetingId}`;
  await sh(["docker", "rm", "-f", name]);
  for (const f of ["status.json"]) fs.rmSync(path.join(m.dir, f), { force: true });

  // Every bot gets its own copy of the signed-in profile: concurrent bots can't share one Chrome
  // profile, and the master copy (written by the sign-in window) never gets touched by a meeting.
  const signedIn = s.botAuthenticated && botAccountReady();
  let profile = PROFILES;
  let profileCopy: string | undefined;
  if (signedIn) {
    profileCopy = path.join(DATA, "tmp-profiles", meetingId);
    fs.rmSync(profileCopy, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(profileCopy), { recursive: true });
    await sh(["cp", "-a", PROFILES, profileCopy]);
    for (const junk of ["Singleton*", "Default/Cache", "Default/Code Cache", "Default/GPUCache"]) await sh(["sh", "-c", `rm -rf "${profileCopy}"/${junk}`]);
    profile = profileCopy;
  } else {
    profileCopy = path.join(DATA, "tmp-profiles", meetingId);   // guests get an empty throwaway profile
    fs.rmSync(profileCopy, { recursive: true, force: true });
    fs.mkdirSync(profileCopy, { recursive: true });
    profile = profileCopy;
  }
  const cfg = {
    mode: "join", meetingId, meetingUrl: m.meeting_url, botName: s.botName, authenticated: signedIn,
    quality: s.quality, lobbyTimeoutSec: s.lobbyTimeoutSec, aloneTimeoutSec: s.aloneTimeoutSec, everyoneLeftSec: s.everyoneLeftSec ?? 15,
    maxDurationSec: 4 * 3600, chatNotice: s.chatNotice || null,
  };
  const r = await sh(["docker", "run", "-d", "--name", name, "--shm-size=2g", "--cpus=3", "--memory=4g",
    "-e", `BOT_CONFIG=${JSON.stringify(cfg)}`, "-v", `${m.dir}:/out`, "-v", `${profile}:/profile`,
    "-p", "127.0.0.1::6080", BOT_IMAGE]);
  if (r.code !== 0) {
    updateMeeting(meetingId, { status: "failed", error: `docker run failed: ${r.err.slice(0, 300)}` });
    emit("meeting", { id: meetingId });
    return;
  }
  const port = await vncPort(name);
  updateMeeting(meetingId, { status: "joining", status_detail: signedIn ? "signed in" : "guest", container: name, vnc_port: port, started_at: Date.now(), error: null });
  emit("meeting", { id: meetingId });
  log("bot started", meetingId, name, "vnc", port);
  if (!respawn.has(meetingId)) respawn.set(meetingId, { first: Date.now(), count: 0 });
  const state = { lastStatus: "joining", profileCopy, startedAt: Date.now(), timer: setInterval(() => poll(meetingId, name), 2000) };
  running.set(meetingId, state);
}

async function poll(meetingId: string, name: string) {
  const st = running.get(meetingId);
  const m = getMeeting(meetingId);
  if (!st || !m) return;
  let status: any = null;
  try { status = JSON.parse(fs.readFileSync(path.join(m.dir, "status.json"), "utf8")); } catch {}
  const map: Record<string, string> = { joining: "joining", waiting_room: "waiting_room", admitted: "joining", recording: "recording", finalizing: "finalizing" };
  const key = status ? `${status.status}|${status.knock || ""}|${status.message || ""}` : "";
  if (status && key !== st.lastStatus && map[status.status]) {
    st.lastStatus = key;
    updateMeeting(meetingId, { status: map[status.status], status_detail: status.message || (status.knock > 1 ? `knock ${status.knock}` : null) });
    emit("meeting", { id: meetingId });
    if (status.status === "waiting_room" && !status.knock) emit("toast", { kind: "info", text: `${getSettings().botName} is waiting to be admitted to “${m.title}”` });
  }
  if (m.meeting_url?.includes("/new")) {
    // Host mode: the bot created the meeting — record its real link.
    try { const u = fs.readFileSync(path.join(m.dir, "meeting-url.txt"), "utf8").trim(); if (u) { updateMeeting(meetingId, { meeting_url: u }); emit("meeting", { id: meetingId }); emit("toast", { kind: "info", text: `Meeting created: ${u}` }); } } catch {}
  }
  if (status?.status === "recording" && getSettings().liveTranscript !== false) startLive(meetingId, name, m.dir, status.recordingStartedAt).catch((e) => log("live start failed", e));
  const insp = await sh(["docker", "inspect", "-f", "{{.State.Running}} {{.State.ExitCode}}", name]);
  if (insp.code !== 0 || insp.out.startsWith("true")) return;
  // container exited
  clearInterval(st.timer);
  await stopLive(meetingId);
  running.delete(meetingId);
  if (st.profileCopy) fs.rmSync(st.profileCopy, { recursive: true, force: true });
  // Best effort: a missing meeting folder or a full disk must never take the whole core down.
  await sh(["docker", "logs", "--tail", "400", name]).then(l => {
    fs.mkdirSync(m.dir, { recursive: true });
    fs.writeFileSync(path.join(m.dir, "container.log"), l.out + "\n" + l.err);
  }).catch(e => log("could not save container.log", m.id, String(e)));
  await sh(["docker", "rm", "-f", name]);
  let meta: any = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(m.dir, "meta.json"), "utf8")); } catch {}
  const ok = meta.endStatus === "done" && (meta.video || meta.audio);
  log("bot exited", meetingId, insp.out, meta.endStatus, meta.reason);
  if (!ok) {
    const reason = meta.reason || status?.reason || "bot_exited";
    const r = respawn.get(meetingId) || { first: Date.now(), count: 0 };
    if (reason === "refused" && !r.stopped && r.count < RESPAWN_DELAYS_S.length && Date.now() - r.first < RESPAWN_WINDOW_MS) {
      const wait = RESPAWN_DELAYS_S[r.count++];
      respawn.set(meetingId, r);
      updateMeeting(meetingId, { status: "joining", status_detail: `Google refused the guest; new bot in ${wait}s (${r.count + 1}/3)`, container: null, vnc_port: null });
      emit("meeting", { id: meetingId });
      log("respawn", meetingId, "in", wait, "s");
      r.timer = setTimeout(() => { r.timer = undefined; if (!r.stopped) startBot(meetingId).catch((e) => log("respawn failed", e)); }, wait * 1000);
      return;
    }
    respawn.delete(meetingId);
    updateMeeting(meetingId, { status: "failed", error: humanReason(reason, meta.message), container: null, vnc_port: null, ended_at: Date.now() });
    emit("meeting", { id: meetingId });
    emit("toast", { kind: "error", text: `Bot couldn't record “${m.title}”: ${humanReason(reason)}` });
    return;
  }
  updateMeeting(meetingId, {
    status: "finalizing", container: null, vnc_port: null, ended_at: meta.endedAt || Date.now(),
    duration_sec: meta.durationSec, video_file: meta.video, audio_file: meta.audio, status_detail: meta.reason,
  });
  emit("meeting", { id: meetingId });
  const { afterCapture } = await import("./pipeline.ts");
  afterCapture(meetingId);
}

export function humanReason(r: string, msg?: string) {
  if (r === "nobody_joined") return "Nobody else joined the meeting, so the bot left without recording.";
  const map: Record<string, string> = {
    refused: "Google kept refusing the anonymous guest bot (the host never got a request). Sign in a bot account in Settings to avoid this.",
    rejected: "The host denied the join request.",
    lobby_timeout: "Nobody admitted the bot from the waiting room.",
    captcha: "Google showed a captcha (bot detection).",
    sign_in_required: "This meeting only allows signed-in users — sign in the bot account in Settings.",
    no_join_button: "Couldn't find the join button (Meet UI changed or invalid link).",
    stopped_before_join: "Stopped before joining.",
    invalid_link: "The meeting link is invalid or has expired.",
    invalid_or_signin: "Meet rejected the guest join — the link is invalid or the meeting only allows signed-in users. Sign in the bot account in Settings.",
  };
  return map[r] || msg || r;
}

export async function stopBot(meetingId: string) {
  const r = respawn.get(meetingId);
  if (r) {
    r.stopped = true;
    if (r.timer) { clearTimeout(r.timer); respawn.delete(meetingId); updateMeeting(meetingId, { status: "failed", error: "Stopped before the bot got in.", ended_at: Date.now() }); emit("meeting", { id: meetingId }); }
  }
  if (isAttendeeMeeting(getMeeting(meetingId)) && await stopAttendeeBot(meetingId)) return;
  // SIGTERM → bot leaves the call, finalizes the recording, exits.
  log("stop requested", meetingId, new Error().stack?.split("\n").slice(2, 4).map(l => l.trim()).join(" < "));
  const k = await sh(["docker", "kill", "--signal", "SIGTERM", `wmtbot-${meetingId}`]);
  // No container to signal (e.g. the app restarted and lost its retry timer): nobody will ever update this meeting, so close it here.
  if (k.code !== 0 && /no such container/i.test(k.err)) failIfOrphaned(meetingId, "Stopped before the bot got in.");
}

const PRE_RECORDING = ["scheduled", "joining", "waiting_room"];

/** A bot meeting that hasn't started recording but has no running bot or pending retry can never finish by itself: mark it failed. */
export function failIfOrphaned(meetingId: string, reason: string): boolean {
  const m = getMeeting(meetingId);
  if (!m || m.source !== "bot" || !PRE_RECORDING.includes(m.status) || running.has(meetingId) || respawn.get(meetingId)?.timer) return false;
  respawn.delete(meetingId);
  updateMeeting(meetingId, { status: "failed", error: reason, ended_at: Date.now() });
  emit("meeting", { id: meetingId });
  return true;
}

/** After a restart: bot meetings stuck before recording whose container is gone (not in `aliveIds`) are failed, so they show Retry instead of a spinner. */
export function failStaleBotMeetings(aliveIds: Set<string>, rows: { id: string }[]): number {
  let n = 0;
  for (const { id } of rows) if (!aliveIds.has(id) && failIfOrphaned(id, "Interrupted: the app restarted before the bot got in. Press Retry.")) n++;
  return n;
}

export async function recoverBots() {
  const { db } = await import("./db.ts");
  recoverAttendeeBots(db.query("SELECT * FROM meetings WHERE container LIKE 'attendee:%' AND status IN ('joining','waiting_room','recording','finalizing')").all());
  // After a core restart, re-attach to bot containers that are still running.
  const r = await sh(["docker", "ps", "--filter", "name=wmtbot-", "--format", "{{.Names}}"]).catch(() => ({ code: 1, out: "", err: "" }));   // no docker CLI on the server image
  for (const name of r.out.split("\n").filter(Boolean)) {
    const id = name.replace("wmtbot-", "");
    if (getMeeting(id) && !running.has(id)) running.set(id, { lastStatus: "", timer: setInterval(() => poll(id, name), 2000) });
  }
  if (r.code === 0) {   // only when docker answered: otherwise we can't tell a dead bot from an unreachable daemon
    const stale = db.query(`SELECT id FROM meetings WHERE source = 'bot' AND status IN ('scheduled','joining','waiting_room') AND (container IS NULL OR container NOT LIKE 'attendee:%')`).all() as { id: string }[];
    const n = failStaleBotMeetings(new Set(r.out.split("\n").filter(Boolean).map(x => x.replace("wmtbot-", ""))), stale);
    if (n) log("closed", n, "bot meeting(s) left over from a restart");
  }
}

// ---- bot Google account login (noVNC) ----------------------------------------------
// ---- Bot account sign-in
// Preferred: a real Chrome window on the user's desktop (own profile dir, not their normal Chrome).
// --password-store=basic makes Chrome encrypt cookies with the same fixed key the bot's Chrome uses
// inside Docker (no keyring there), so the session the user creates here decrypts in the container.
// Fallback (no desktop Chrome): Chrome inside the bot container, shown through noVNC.
let loginWindow: ReturnType<typeof Bun.spawn> | null = null;

function hostChrome() {
  return ["/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/opt/google/chrome/chrome", "/usr/bin/chromium"].find((p) => fs.existsSync(p));
}

export async function startLogin(opts: { mode?: "window" | "vnc" } = {}) {
  if (running.size) throw new Error("Stop running bots before signing in the bot account");
  if (loginWindow || loginContainer) throw new Error("The sign-in window is already open");
  const chrome = hostChrome();
  const display = process.env.DISPLAY || process.env.WAYLAND_DISPLAY;
  if ((opts.mode || "window") === "window" && chrome && display) {
    fs.mkdirSync(PROFILES, { recursive: true });
    for (const f of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) fs.rmSync(path.join(PROFILES, f), { force: true });
    loginWindow = Bun.spawn([chrome, `--user-data-dir=${PROFILES}`, "--password-store=basic", "--no-first-run",
      "--no-default-browser-check", "--disable-sync", "--new-window", "--window-size=1100,820", "--class=WMTNotetakerSignIn",
      "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmeet.google.com%2Flanding&hl=en"],
      { stdout: "ignore", stderr: "ignore", env: { ...process.env } });
    log("bot sign-in window opened", loginWindow.pid);
    loginWindow.exited.then(() => {
      loginWindow = null;
      const info = botAccountInfo();
      log("bot sign-in window closed", JSON.stringify(info));
      emit("botLogin", info);
      emit("toast", info.signedIn
        ? { kind: "success", text: `Bot account saved${info.email ? ` (${info.email})` : ""} — the bot will join signed in.` }
        : { kind: "info", text: "Sign-in window closed — no Google sign-in found. The bot will keep joining as a guest." });
    });
    return { mode: "window" as const };
  }
  const ds = await dockerStatus();
  if (!ds.image) throw new Error(ds.reason || "Docker/bot image unavailable");
  const name = "wmtbot-login";
  await sh(["docker", "rm", "-f", name]);
  const r = await sh(["docker", "run", "-d", "--name", name, "--shm-size=2g", "-e", `BOT_CONFIG=${JSON.stringify({ mode: "login" })}`,
    "-e", "SCREEN_W=1280", "-e", "SCREEN_H=800", "-v", `${PROFILES}:/profile`, "-p", "127.0.0.1::6080", BOT_IMAGE]);
  if (r.code !== 0) throw new Error(r.err);
  loginContainer = name;
  await Bun.sleep(1500);
  return { mode: "vnc" as const, port: await vncPort(name) };
}

export async function stopLogin() {
  if (loginWindow) {
    // SIGTERM lets Chrome flush cookies to disk before exiting.
    loginWindow.kill("SIGTERM");
    await Promise.race([loginWindow.exited, Bun.sleep(8000)]);
  }
  if (loginContainer) {
    await sh(["docker", "exec", loginContainer, "pkill", "-TERM", "chrome"]);
    await Bun.sleep(3000);
    await sh(["docker", "rm", "-f", loginContainer]);
    loginContainer = null;
  }
}

export function loginOpen() { return !!(loginWindow || loginContainer); }

/** Forget the bot account (deletes the saved profile). */
export async function resetBotAccount() {
  await stopLogin();
  fs.rmSync(PROFILES, { recursive: true, force: true });
}

/** Is the saved profile really signed in to Google, and as whom? */
export function botAccountInfo(): { signedIn: boolean; email: string | null; name: string | null } {
  let signedIn = false, email: string | null = null, name: string | null = null;
  // Regional sign-ins (e.g. India) put the session on .google.co.in; newer Chrome keeps the DB in Network/.
  const cookies = [path.join(PROFILES, "Default", "Network", "Cookies"), path.join(PROFILES, "Default", "Cookies")].find((f) => fs.existsSync(f)) || "";
  if (cookies) {
    // Chrome keeps the DB locked while running, so read a copy.
    const tmp = path.join(DATA, `.cookies-${process.pid}.db`);
    try {
      fs.copyFileSync(cookies, tmp);
      const { Database } = require("bun:sqlite");
      const db = new Database(tmp, { readonly: true });
      const row = db.query("SELECT count(*) AS n FROM cookies WHERE (host_key LIKE '%.google.%' AND name IN ('SID','__Secure-1PSID','__Secure-3PSID')) OR (host_key = 'meet.google.com' AND name IN ('OSID','__Secure-OSID'))").get() as any;
      signedIn = (row?.n || 0) > 0;
      db.close();
    } catch {} finally { fs.rmSync(tmp, { force: true }); }
  }
  try {
    const prefs = JSON.parse(fs.readFileSync(path.join(PROFILES, "Default", "Preferences"), "utf8"));
    const acct = prefs.account_info?.[0];
    if (acct) { email = acct.email || null; name = acct.full_name || null; }
    email ||= prefs.google?.services?.last_signed_in_username || prefs.google?.services?.last_username || null;
  } catch {}
  return { signedIn, email, name };
}

export function botAccountReady() { return botAccountInfo().signedIn; }

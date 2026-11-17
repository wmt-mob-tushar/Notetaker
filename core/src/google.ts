// Google OAuth (desktop loopback), Calendar sync, Gmail send.
import fs from "node:fs";
import path from "node:path";
import { SECRETS, PORT } from "./config.ts";
import { db, getSettings } from "./db.ts";
import { log } from "./events.ts";

const TOKEN_FILE = path.join(SECRETS, "google.json");
const SCOPES = ["openid", "email", "profile",
  "https://www.googleapis.com/auth/calendar.events",   // read events + add the bot account as a guest
  "https://www.googleapis.com/auth/gmail.send"];
// On a server, PUBLIC_URL is the address people open the dashboard at (must match the OAuth client's redirect URI).
const REDIRECT = `${(process.env.PUBLIC_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, "")}/api/auth/google/callback`;

type Tokens = { access_token: string; refresh_token?: string; expires_at: number; email?: string; name?: string };

function readTokens(): Tokens | null {
  try { return JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8")); } catch { return null; }
}
function writeTokens(t: Tokens) { fs.writeFileSync(TOKEN_FILE, JSON.stringify(t), { mode: 0o600 }); }

export function googleAccount() {
  const t = readTokens();
  return t ? { connected: true, email: t.email, name: t.name } : { connected: false };
}

export function authUrl(state: string) {
  const s = getSettings();
  if (!s.googleClientId) throw new Error("Set the Google OAuth client ID/secret in Settings first");
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.search = new URLSearchParams({
    client_id: s.googleClientId, redirect_uri: REDIRECT, response_type: "code", scope: SCOPES.join(" "),
    access_type: "offline", prompt: "consent", state,
  }).toString();
  return u.toString();
}

export async function exchangeCode(code: string) {
  const s = getSettings();
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: s.googleClientId, client_secret: s.googleClientSecret, redirect_uri: REDIRECT, grant_type: "authorization_code" }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(j.error_description || j.error || "token exchange failed");
  const t: Tokens = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + j.expires_in * 1000 - 60000 };
  const me: any = await (await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { authorization: `Bearer ${t.access_token}` } })).json();
  t.email = me.email; t.name = me.name;
  writeTokens(t);
  return t;
}

export function disconnect() { fs.rmSync(TOKEN_FILE, { force: true }); }

async function token(): Promise<string> {
  const t = readTokens();
  if (!t) throw new Error("Google account not connected");
  if (Date.now() < t.expires_at) return t.access_token;
  const s = getSettings();
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ refresh_token: t.refresh_token || "", client_id: s.googleClientId, client_secret: s.googleClientSecret, grant_type: "refresh_token" }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(`Google token refresh failed: ${j.error}`);
  t.access_token = j.access_token; t.expires_at = Date.now() + j.expires_in * 1000 - 60000;
  writeTokens(t);
  return t.access_token;
}

// ---- Calendar ------------------------------------------------------------------------
const LINK_RES: [string, RegExp][] = [
  ["google_meet", /(?:https?:\/\/)?meet\.google\.com\/(?:[\w-]+\/)*?([a-z]{3}-[a-z]{4}-[a-z]{3})\b/i],
  ["zoom", /https:\/\/[\w.-]*zoom\.us\/(j|my|w)\/[^\s"<>]+/i],
  ["teams", /https:\/\/teams\.(microsoft|live)\.com\/(l\/meetup-join|meet)\/[^\s"<>]+/i],
];

export function findMeetingLink(ev: any): { url: string; platform: string } | null {
  if (ev.hangoutLink) return { url: ev.hangoutLink, platform: "google_meet" };
  for (const ep of ev.conferenceData?.entryPoints || []) {
    if (ep.entryPointType === "video" && ep.uri) {
      const p = LINK_RES.find(([, re]) => re.test(ep.uri));
      return { url: ep.uri, platform: p?.[0] || "other" };
    }
  }
  const hay = `${ev.location || ""} ${ev.description || ""}`;
  for (const [platform, re] of LINK_RES) {
    const m = re.exec(hay);
    if (m) return { url: platform === "google_meet" ? `https://meet.google.com/${m[1].toLowerCase()}` : m[0], platform };
  }
  return null;
}

export async function syncCalendar() {
  if (!readTokens()) return 0;
  const tk = await token();
  const u = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
  u.search = new URLSearchParams({
    timeMin: new Date(Date.now() - 6 * 3600e3).toISOString(), timeMax: new Date(Date.now() + 14 * 86400e3).toISOString(),
    singleEvents: "true", orderBy: "startTime", maxResults: "250", conferenceDataVersion: "1",
  }).toString();
  const r = await fetch(u, { headers: { authorization: `Bearer ${tk}` } });
  const j: any = await r.json();
  if (!r.ok) throw new Error(`Calendar sync failed: ${j.error?.message || r.status}`);
  const upsert = db.query(`INSERT INTO calendar_events(id, provider, title, start, end, meeting_url, platform, organizer, is_organizer, attendees, declined, updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, start=excluded.start, end=excluded.end,
    meeting_url=excluded.meeting_url, platform=excluded.platform, organizer=excluded.organizer, is_organizer=excluded.is_organizer,
    attendees=excluded.attendees, declined=excluded.declined, updated_at=excluded.updated_at`);
  const seen: string[] = [];
  for (const ev of j.items || []) {
    if (ev.status === "cancelled" || !ev.start?.dateTime) continue; // skip all-day events
    const link = findMeetingLink(ev);
    const me = (ev.attendees || []).find((a: any) => a.self);
    const id = `google:${ev.id}`;
    seen.push(id);
    upsert.run(id, "google", ev.summary || "(no title)", Date.parse(ev.start.dateTime), Date.parse(ev.end.dateTime),
      link?.url || null, link?.platform || null, ev.organizer?.email || null, ev.organizer?.self ? 1 : 0,
      JSON.stringify((ev.attendees || []).filter((a: any) => !a.resource).map((a: any) => ({ email: a.email, name: a.displayName || null, response: a.responseStatus }))),
      me?.responseStatus === "declined" ? 1 : 0, Date.now());
  }
  // remove future events that disappeared from the calendar
  const future = db.query("SELECT id FROM calendar_events WHERE provider='google' AND user_id IS NULL AND start > ?").all(Date.now()) as any[];
  for (const f of future) if (!seen.includes(f.id)) db.query("DELETE FROM calendar_events WHERE id = ? AND meeting_id IS NULL").run(f.id);
  log("calendar synced", seen.length, "events");
  await inviteBot(j.items || [], tk).catch((e) => log("bot invite failed:", String(e)));
  return seen.length;
}

// ---- Gmail send ------------------------------------------------------------------------
function b64url(s: string | Buffer) { return Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }

export async function gmailSend(to: string[], subject: string, html: string, attachments: { name: string; content: string; type: string }[] = []) {
  const tk = await token();
  const boundary = "wmt" + Math.random().toString(36).slice(2);
  const encSubject = `=?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`;
  let mime = `To: ${to.join(", ")}\r\nSubject: ${encSubject}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n` +
    `--${boundary}\r\nContent-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(html).toString("base64")}\r\n`;
  for (const a of attachments) {
    mime += `--${boundary}\r\nContent-Type: ${a.type}; name="${a.name}"\r\nContent-Disposition: attachment; filename="${a.name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(a.content).toString("base64")}\r\n`;
  }
  mime += `--${boundary}--`;
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST", headers: { authorization: `Bearer ${tk}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: b64url(mime) }),
  });
  if (!r.ok) throw new Error(`Gmail send failed: ${(await r.text()).slice(0, 200)}`);
}

/**
 * Otter/Fireflies/Recall-style: put the bot account's email on the invite of meetings it will join.
 * A signed-in bot that is on the invite skips the waiting room and isn't caught by "knocking disabled",
 * which otherwise auto-denies anonymous bots. Only touches events you organise; sendUpdates=none so
 * attendees get no email. Recurring meetings are patched once on the series.
 */
let inviteScopeWarned = false;
async function inviteBot(items: any[], tk: string) {
  const s = getSettings();
  const bot = (s.botEmail || "").trim().toLowerCase();
  if (!s.inviteBot || !bot || s.autoJoin === "off") return;
  const done = new Set<string>();
  for (const ev of items) {
    if (ev.status === "cancelled" || !ev.start?.dateTime || !ev.organizer?.self) continue;
    if (Date.parse(ev.end?.dateTime || ev.start.dateTime) < Date.now()) continue;
    if (findMeetingLink(ev)?.platform !== "google_meet") continue;
    const title = (ev.summary || "").toLowerCase();
    if ((s.excludeKeywords || []).some((k: string) => k && title.includes(k.toLowerCase()))) continue;
    if ((ev.attendees || []).some((a: any) => (a.email || "").toLowerCase() === bot)) continue;
    const target = ev.recurringEventId || ev.id;
    if (done.has(target)) continue;
    done.add(target);
    // Re-read the target (series or single event) so we append to its real attendee list.
    const base = `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(target)}`;
    const cur: any = await (await fetch(base, { headers: { authorization: `Bearer ${tk}` } })).json();
    if ((cur.attendees || []).some((a: any) => (a.email || "").toLowerCase() === bot)) continue;
    const attendees = [...(cur.attendees || [])];
    if (!attendees.some((a: any) => a.self || a.organizer)) attendees.push({ email: cur.organizer?.email, organizer: true, responseStatus: "accepted" });
    attendees.push({ email: bot, displayName: s.botName || "WMT Notetaker", responseStatus: "accepted" });
    const r = await fetch(`${base}?sendUpdates=none`, {
      method: "PATCH", headers: { authorization: `Bearer ${tk}`, "content-type": "application/json" },
      body: JSON.stringify({ attendees }),
    });
    if (r.status === 403) {
      if (!inviteScopeWarned) { inviteScopeWarned = true; log("bot invite: Google token lacks calendar.events — reconnect Google in Settings"); }
      return;
    }
    if (!r.ok) { log("bot invite failed for", ev.summary, r.status, (await r.text()).slice(0, 200)); continue; }
    log("added bot to invite:", ev.summary);
  }
}

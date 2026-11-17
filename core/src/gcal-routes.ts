// HTTP routes for Google Calendar sync. Returns null for paths it doesn't own so server.ts can fall through.
import { randomBytes } from "node:crypto";
import { db, getSettings } from "./db.ts";
import { log } from "./events.ts";
import {
  SESSION_COOKIE, clearCookie, createSession, currentUser, destroySession, parseCookies, safeEqual, setCookie, upsertUser, type User,
} from "./auth.ts";
import { CAL_SCOPE, consentUrl, exchangeCode, googleEnv, idTokenClaims, oauthConfigured } from "./gcal-api.ts";
import { connectionForUser, disconnectUser, queueSync, saveConnection, syncConnection, getConnection } from "./gcal-sync.ts";
import { rateLimit } from "./ratelimit.ts";
import { findActiveBotMeeting, shouldAutoJoin } from "./autojoin.ts";

/** Seam for tests: the real implementation (scheduler.sendBot) is loaded lazily so this module stays light. */
export const botDeps = {
  send: async (o: { title: string; url: string; eventId?: string; start?: number; end?: number; attendees?: any[] }): Promise<string> =>
    (await import("./scheduler.ts")).sendBot(o),
};

const STATE_COOKIE = "wmt_oauth_state";
const json = (d: unknown, status = 200, headers: Record<string, string | string[]> = {}) => {
  const h = new Headers({ "cache-control": "no-store" });
  for (const [k, v] of Object.entries(headers)) for (const x of [v].flat()) h.append(k, x);
  return Response.json(d, { status, headers: h });
};
const err = (msg: string, status = 400) => json({ error: msg }, status);

const secure = () => googleEnv().redirectUri.startsWith("https://");
const appOrigin = () => { try { return new URL(googleEnv().redirectUri).origin; } catch { return ""; } };
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Browser CSRF guard for state-changing calls: if an Origin header is sent it must be ours. */
function sameOrigin(req: Request, url: URL) {
  const o = req.headers.get("origin");
  return !o || o === url.origin || o === appOrigin();
}

function page(title: string, body: string, status = 200, headers: Record<string, string | string[]> = {}) {
  const h = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  for (const [k, v] of Object.entries(headers)) for (const x of [v].flat()) h.append(k, x);
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<body style="font-family:system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;line-height:1.5"><h2>${esc(title)}</h2>${body}</body>`, { status, headers: h });
}
const redirect = (to: string, headers: Record<string, string | string[]> = {}) => {
  const h = new Headers({ location: to, "cache-control": "no-store" });
  for (const [k, v] of Object.entries(headers)) for (const x of [v].flat()) h.append(k, x);
  return new Response(null, { status: 302, headers: h });
};

function allowedEmail(email: string) {
  const list = (process.env.ALLOWED_EMAIL_DOMAINS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  return !list.length || list.includes(email.split("@")[1] || "");
}

// ---- events API -------------------------------------------------------------------------------
function parseTime(v: string | null): number | null | undefined {
  if (v == null || v === "") return undefined;
  const n = /^\d{10,13}$/.test(v) ? (v.length <= 10 ? Number(v) * 1000 : Number(v)) : Date.parse(v);
  return Number.isFinite(n) ? n : null;
}

function listEventsFor(user: User, url: URL) {
  const from = parseTime(url.searchParams.get("from")), to = parseTime(url.searchParams.get("to"));
  if (from === null || to === null) return err("from/to must be ISO 8601 dates or epoch milliseconds");
  const lo = from ?? Date.now(), hi = to ?? lo + 30 * 86400e3;
  if (hi < lo) return err("`to` must not be before `from`");
  if (hi - lo > 400 * 86400e3) return err("Date range too large (max 400 days)");
  const onlyMeetings = url.searchParams.get("meetings") === "1";   // only events that carry a meeting link
  const rows = db.query(`SELECT id, google_event_id, calendar_id, title, description, start, end, all_day, timezone, status, meeting_url, platform,
      organizer, is_organizer, attendees, html_link, updated_at_google, meeting_id, declined, auto_join,
      (SELECT status FROM meetings WHERE meetings.id = calendar_events.meeting_id) AS bot_status
    FROM calendar_events WHERE user_id = ? AND end > ? AND start < ? ${onlyMeetings ? "AND meeting_url IS NOT NULL" : ""} ORDER BY start, id LIMIT 1000`).all(user.id, lo, hi) as any[];
  return json(rows.map(raw => {
    const { organizer, attendees, is_organizer, all_day, declined, auto_join, ...r } = raw;
    return {
      ...r, organizer_email: organizer, is_organizer: !!is_organizer, all_day: !!all_day, declined: !!declined, attendees: JSON.parse(attendees || "[]"),
      bot_enabled: !!raw.meeting_url && raw.platform === "google_meet" && shouldAutoJoin(raw, user.email),   // on by default; auto_join = 0 means the user switched it off
    };
  }));
}

// ---- webhook ----------------------------------------------------------------------------------
function webhook(req: Request, ip: string): Response {
  if (!rateLimit(`webhook:${ip}`, 300, 60_000)) return err("rate limited", 429);
  const secret = googleEnv().webhookSecret;
  const token = req.headers.get("x-goog-channel-token") || "";
  if (!secret || !safeEqual(token, secret)) return err("forbidden", 403);
  const channelId = req.headers.get("x-goog-channel-id") || "";
  const state = req.headers.get("x-goog-resource-state") || "";
  if (state === "sync" || !channelId) return new Response(null, { status: 200 });          // channel created; no data to fetch
  const conn = db.query("SELECT id, resource_id, status FROM google_connections WHERE channel_id = ?").get(channelId) as { id: number; resource_id: string | null; status: string } | null;
  const resource = req.headers.get("x-goog-resource-id");
  if (conn && conn.status === "active" && (!resource || !conn.resource_id || resource === conn.resource_id)) queueSync(conn.id);   // notifications carry no event data: just re-sync
  return new Response(null, { status: 200 });                                              // respond immediately; the sync runs in the background
}

// ---- desktop sign-in hand-off ---------------------------------------------------------------------
// The desktop app opens Google sign-in in the user's default browser (their real Google session). When the OAuth callback
// finishes there, the session is parked under a one-time nonce that only the desktop window knows; it then claims it
// and gets the session cookie for its own window.
const DESKTOP_COOKIE = "wmt_desktop";
const NONCE_RE = /^[A-Za-z0-9_-]{24,100}$/;
const desktopClaims = new Map<string, { token: string; maxAgeSec: number; exp: number }>();
const purgeClaims = () => { for (const [k, v] of desktopClaims) if (v.exp < Date.now()) desktopClaims.delete(k); };

// ---- main router ------------------------------------------------------------------------------
export async function handleGoogleRoute(req: Request, url: URL, ip = "unknown"): Promise<Response | null> {
  const p = url.pathname, method = req.method;

  if (p === "/api/google/webhook" && method === "POST") return webhook(req, ip);

  if (p === "/api/google/desktop-claim" && method === "GET") {
    if (!rateLimit(`claim:${ip}`, 120, 60_000)) return err("rate limited", 429);
    const nonce = url.searchParams.get("nonce") || "";
    const c = NONCE_RE.test(nonce) ? desktopClaims.get(nonce) : undefined;
    if (!c || c.exp < Date.now()) return json({ ok: false });
    desktopClaims.delete(nonce);   // one use
    return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": setCookie(SESSION_COOKIE, c.token, { maxAge: c.maxAgeSec, secure: secure() }) } });
  }

  if (p === "/api/google/connect" && method === "GET") {
    if (!rateLimit(`connect:${ip}`, 10, 60_000)) return err("Too many attempts, try again in a minute", 429);
    if (!oauthConfigured()) return err("Google sign-in is not configured on this server (GOOGLE_* / TOKEN_ENCRYPTION_KEY env vars)", 503);
    const state = randomBytes(24).toString("base64url");
    const nonce = url.searchParams.get("desktop") || "";
    const cookies = [setCookie(STATE_COOKIE, state, { maxAge: 600, secure: secure(), path: "/api/google" })];
    if (NONCE_RE.test(nonce)) cookies.push(setCookie(DESKTOP_COOKIE, nonce, { maxAge: 600, secure: secure(), path: "/api/google" }));
    return redirect(consentUrl(state), { "set-cookie": cookies });
  }

  if (p === "/api/google/callback" && method === "GET") {
    if (!rateLimit(`connect:${ip}`, 20, 60_000)) return err("Too many attempts, try again in a minute", 429);
    const clear = [clearCookie(STATE_COOKIE, secure(), "/api/google"), clearCookie(DESKTOP_COOKIE, secure(), "/api/google")];
    const landing = () => (getSettings().onboarded ? "/#/calendar" : "/#/onboarding");   // mid-setup: return to the setup guide, not the calendar page
    const back = (q: string) => redirect(`${appOrigin()}${landing()}?google=${q}`, { "set-cookie": clear });
    const failPage = (title: string, msg: string, status = 400) => page(title, `<p>${esc(msg)}</p><p><a href="/api/google/connect">Reconnect Google Calendar</a></p>`, status, { "set-cookie": clear });

    if (url.searchParams.get("error")) return back(url.searchParams.get("error") === "access_denied" ? "denied" : "error");
    const state = url.searchParams.get("state") || "", cookieState = parseCookies(req.headers.get("cookie"))[STATE_COOKIE] || "";
    if (!state || !cookieState || !safeEqual(state, cookieState)) return failPage("Sign-in expired", "The sign-in request could not be verified (it may have expired or been opened in another browser). Please try again.");
    const code = url.searchParams.get("code") || "";
    if (!code || code.length > 2048) return failPage("Sign-in failed", "Google did not return an authorisation code.");

    try {
      const t = await exchangeCode(code);
      if (!(t.scope || "").split(" ").includes(CAL_SCOPE)) return failPage("Calendar access not granted", "Calendar permission wasn't granted. Reconnect and keep the calendar checkbox ticked.");
      if (!t.refresh_token) return failPage("Reconnect needed", "Google didn't return a refresh token, so we can't keep your calendar in sync. Remove WMT Notetaker at myaccount.google.com/permissions, then reconnect.");
      const c = idTokenClaims(t.id_token);
      if (!c.emailVerified) return failPage("Email not verified", "Your Google account's email address isn't verified.", 403);
      if (!allowedEmail(c.email)) return failPage("Not allowed", "This Google account's domain isn't allowed to use this site.", 403);
      const user = upsertUser(c.sub, c.email, c.name);
      const conn = saveConnection(user.id, c.email, t.refresh_token);
      const s = createSession(user.id);
      queueSync(conn.id);   // initial full sync, then the watch channel
      const nonce = parseCookies(req.headers.get("cookie"))[DESKTOP_COOKIE] || "";
      if (NONCE_RE.test(nonce)) {   // started from the desktop app: hand the session to it instead of signing this browser in
        purgeClaims(); desktopClaims.set(nonce, { token: s.token, maxAgeSec: s.maxAgeSec, exp: Date.now() + 10 * 60_000 });
        return page("Connected", `<p>Google Calendar is connected as <b>${esc(c.email)}</b>.</p><p>You can close this tab and go back to Cadence.</p>`, 200, { "set-cookie": clear });
      }
      return redirect(`${appOrigin()}${landing()}?google=connected`, { "set-cookie": [...clear, setCookie(SESSION_COOKIE, s.token, { maxAge: s.maxAgeSec, secure: secure() })] });
    } catch (e) {
      log("google callback failed:", String((e as Error).message || e).slice(0, 200));
      return failPage("Sign-in failed", "Couldn't complete the Google sign-in. Please try again.", 502);
    }
  }

  if (!p.startsWith("/api/google/") && !p.startsWith("/api/calendar/events")) return null;

  // everything below needs a signed-in user
  const user = currentUser(req);

  if (p === "/api/google/status" && method === "GET") {
    const conn = user ? connectionForUser(user.id) : null;
    return json({
      configured: oauthConfigured(),
      user: user ? { email: user.email, name: user.name } : null,
      connection: conn && {
        googleEmail: conn.google_email, status: conn.status, lastSyncedAt: conn.last_synced_at, error: conn.error,
        calendarId: conn.calendar_id, realtime: !!conn.channel_id && (conn.channel_expiration ?? Infinity) > Date.now(), channelExpiresAt: conn.channel_expiration,
      },
    });
  }

  if (p === "/api/calendar/events" && method === "GET") return user ? listEventsFor(user, url) : err("Sign in to view your calendar", 401);

  if (method === "POST" && !sameOrigin(req, url)) return err("Cross-origin request blocked", 403);

  let bm: RegExpExecArray | null;
  if ((bm = /^\/api\/calendar\/events\/([^/]+)\/(bot|join-with-bot)$/.exec(p)) && method === "POST") {
    if (!user) return err("Sign in first", 401);
    if (!rateLimit(`bot:${user.id}`, 20, 60_000)) return err("Too many requests, wait a moment", 429);
    let id: string; try { id = decodeURIComponent(bm[1]); } catch { return err("bad event id"); }
    const ev = db.query("SELECT * FROM calendar_events WHERE id = ? AND user_id = ?").get(id, user.id) as any;
    if (!ev) return err("Event not found", 404);
    if (!ev.meeting_url || ev.platform !== "google_meet") return err("The bot can only join Google Meet meetings", 400);
    if (ev.end <= Date.now()) return err("This meeting has already ended", 400);

    if (bm[2] === "bot") {   // switch on/off: the bot is on by default and the scheduler joins it 4 minutes before the meeting starts
      const body: any = await req.json().catch(() => null);
      if (typeof body?.enabled !== "boolean") return err("`enabled` (true/false) is required");
      db.query("UPDATE calendar_events SET auto_join = ? WHERE id = ? AND user_id = ?").run(body.enabled ? 1 : 0, id, user.id);
      return json({ ok: true, bot_enabled: body.enabled });
    }

    // join-with-bot: send the bot now (the browser opens the meeting itself). Idempotent unless the last attempt failed.
    const linked = ev.meeting_id ? (db.query("SELECT status FROM meetings WHERE id = ?").get(ev.meeting_id) as { status: string } | null) : null;
    if (linked && linked.status !== "failed") return json({ ok: true, meetingId: ev.meeting_id, alreadyJoined: true, meeting_url: ev.meeting_url });
    const other = findActiveBotMeeting(ev.meeting_url);   // another attendee's calendar already got a bot into this meeting
    if (other) { db.query("UPDATE calendar_events SET meeting_id = ? WHERE id = ?").run(other, ev.id); return json({ ok: true, meetingId: other, alreadyJoined: true, meeting_url: ev.meeting_url }); }
    try {
      const meetingId = await botDeps.send({ title: ev.title, url: ev.meeting_url, eventId: ev.id, start: ev.start, end: ev.end, attendees: JSON.parse(ev.attendees || "[]") });
      return json({ ok: true, meetingId, alreadyJoined: false, meeting_url: ev.meeting_url });
    } catch (e) {
      log("join-with-bot failed:", String((e as Error).message || e).slice(0, 200));
      return err("Couldn't start the bot. Check that Docker and the bot image are available.", 502);
    }
  }

  if (p === "/api/google/sync" && method === "POST") {
    if (!user) return err("Sign in first", 401);
    if (!rateLimit(`sync:${user.id}`, 6, 60_000)) return err("Syncing too often, wait a moment", 429);
    const conn = connectionForUser(user.id);
    if (!conn) return err("Google Calendar isn't connected", 409);
    if (conn.status !== "active") return err("Your Google connection needs to be reconnected", 409);
    const r = await syncConnection(conn.id);
    const fresh = getConnection(conn.id);
    return json({ ok: r.ok, mode: r.mode, error: r.error, lastSyncedAt: fresh?.last_synced_at ?? null, status: fresh?.status ?? "disconnected" }, r.ok ? 200 : 502);
  }

  if (p === "/api/google/disconnect" && method === "POST") {
    if (!user) return err("Sign in first", 401);
    await disconnectUser(user.id);
    return json({ ok: true });
  }

  if (p === "/api/google/logout" && method === "POST") {
    destroySession(req);
    return json({ ok: true }, 200, { "set-cookie": clearCookie(SESSION_COOKIE, secure()) });
  }

  return null;
}

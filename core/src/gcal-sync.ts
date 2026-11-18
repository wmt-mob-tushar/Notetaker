// Google Calendar sync: full + incremental (syncToken), push-notification channels, per-connection locking.
import { randomUUID } from "node:crypto";
import { db } from "./db.ts";
import { emit, log } from "./events.ts";
import { decryptSecret, encryptSecret } from "./crypto.ts";
import {
  GoogleAuthError, GoogleGoneError, GoogleHttpError, googleEnv, webhookConfigured,
  listEvents, listCalendars, refreshAccessToken, revokeToken, stopChannel, watchEvents, type GEvent,
} from "./gcal-api.ts";

export type Connection = {
  id: number; user_id: number; google_email: string; encrypted_refresh_token: string; calendar_id: string;
  sync_token: string | null; channel_id: string | null; resource_id: string | null; channel_expiration: number | null;
  last_synced_at: number | null; status: "active" | "needs_reconnect"; error: string | null;
};

export const WINDOW = { pastDays: 30, futureDays: 180 };
const DAY = 86400e3;

export const getConnection = (id: number) => db.query("SELECT * FROM google_connections WHERE id = ?").get(id) as Connection | null;
export const connectionsForUser = (userId: number) => db.query("SELECT * FROM google_connections WHERE user_id = ? ORDER BY id").all(userId) as Connection[];
export const connectionForUser = (userId: number) => db.query("SELECT * FROM google_connections WHERE user_id = ? ORDER BY id LIMIT 1").get(userId) as Connection | null;
const aad = (userId: number) => `user:${userId}`;

/** Create or replace the user's connection with a fresh refresh token (also used for "Reconnect"). */
export function saveConnection(userId: number, googleEmail: string, refreshToken: string, calendarId = "primary"): Connection {
  const enc = encryptSecret(refreshToken, aad(userId));
  const t = Date.now();
  db.query(`INSERT INTO google_connections(user_id, google_email, encrypted_refresh_token, calendar_id, status, error, created_at, updated_at)
    VALUES(?,?,?,?, 'active', NULL, ?, ?)
    ON CONFLICT(user_id, calendar_id) DO UPDATE SET google_email = excluded.google_email, encrypted_refresh_token = excluded.encrypted_refresh_token,
      status = 'active', error = NULL, updated_at = excluded.updated_at`).run(userId, googleEmail, enc, calendarId, t, t);
  tokenCache.delete(connectionForUser(userId)!.id);
  return db.query("SELECT * FROM google_connections WHERE user_id = ? AND calendar_id = ?").get(userId, calendarId) as Connection;
}

// ---- access tokens (memory only; only the encrypted refresh token is persisted) ---------------
const tokenCache = new Map<number, { token: string; exp: number }>();

async function accessToken(conn: Connection, force = false): Promise<string> {
  const c = tokenCache.get(conn.id);
  if (!force && c && c.exp > Date.now() + 60_000) return c.token;
  let refresh: string;
  try { refresh = decryptSecret(conn.encrypted_refresh_token, aad(conn.user_id)); }
  catch { throw new GoogleAuthError("stored token can't be decrypted (was TOKEN_ENCRYPTION_KEY changed?)"); }
  const r = await refreshAccessToken(refresh);
  tokenCache.set(conn.id, { token: r.access_token, exp: Date.now() + r.expires_in * 1000 });
  return r.access_token;
}

/** Run an API call with a valid access token; on a 401 refresh once and retry, then treat it as revoked. */
async function withAuth<T>(conn: Connection, fn: (token: string) => Promise<T>): Promise<T> {
  try { return await fn(await accessToken(conn)); }
  catch (e) {
    if (!(e instanceof GoogleHttpError) || e.status !== 401) throw e;
    try { return await fn(await accessToken(conn, true)); }
    catch (e2) { if (e2 instanceof GoogleHttpError && e2.status === 401) throw new GoogleAuthError("Google returned 401 after refreshing"); throw e2; }
  }
}

// ---- locking: one operation per connection at a time; queued syncs coalesce into one ------------
const tails = new Map<number, Promise<unknown>>();
const queuedSync = new Map<number, Promise<SyncResult>>();

function exclusive<T>(id: number, fn: () => Promise<T>): Promise<T> {
  const run = (tails.get(id) || Promise.resolve()).catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  tails.set(id, tail);
  tail.then(() => { if (tails.get(id) === tail) tails.delete(id); });
  return run;
}

// ---- event mapping ------------------------------------------------------------------------------
const httpUrl = (u: unknown): string | null => { try { const x = new URL(String(u)); return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : null; } catch { return null; } };
const clip = (s: unknown, n: number) => (s == null ? null : String(s).slice(0, n));

function when(t: any): { ms: number; allDay: boolean; tz: string | null } | null {
  if (t?.dateTime) { const ms = Date.parse(t.dateTime); return Number.isNaN(ms) ? null : { ms, allDay: false, tz: t.timeZone || null }; }
  if (typeof t?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.date)) return { ms: Date.parse(`${t.date}T00:00:00Z`), allDay: true, tz: t.timeZone || null };
  return null;
}

export function meetingUrl(ev: GEvent): string | null {
  if (ev.hangoutLink) return httpUrl(ev.hangoutLink);
  for (const ep of ev.conferenceData?.entryPoints || []) if (ep.entryPointType === "video" && ep.uri) return httpUrl(ep.uri);
  return null;
}
function platformOf(url: string | null) {
  if (!url) return null;
  const h = new URL(url).hostname;
  return h === "meet.google.com" ? "google_meet" : /(^|\.)zoom\.us$/.test(h) ? "zoom" : /(^|\.)(teams\.microsoft|teams\.live)\.com$/.test(h) ? "teams" : "other";
}

type Upsert = ReturnType<typeof prepare>;
const prepare = () => ({
  upsert: db.query(`INSERT INTO calendar_events(id, provider, user_id, calendar_id, google_event_id, title, description, start, end, all_day, timezone, status,
      meeting_url, platform, organizer, is_organizer, attendees, html_link, updated_at_google, raw, declined, updated_at)
    VALUES(?, 'google', ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id, calendar_id, google_event_id) DO UPDATE SET title=excluded.title, description=excluded.description, start=excluded.start, end=excluded.end,
      all_day=excluded.all_day, timezone=excluded.timezone, status=excluded.status, meeting_url=excluded.meeting_url, platform=excluded.platform,
      organizer=excluded.organizer, is_organizer=excluded.is_organizer, attendees=excluded.attendees, html_link=excluded.html_link,
      updated_at_google=excluded.updated_at_google, raw=excluded.raw, declined=excluded.declined, updated_at=excluded.updated_at`),
  del: db.query("DELETE FROM calendar_events WHERE user_id = ? AND calendar_id = ? AND google_event_id = ?"),
});
let stmts: Upsert | null = null;

function applyEvent(conn: Connection, ev: GEvent, calTz: string | null): "upserted" | "deleted" | "skipped" {
  stmts ||= prepare();
  if (!ev?.id) return "skipped";
  if (ev.status === "cancelled") { stmts.del.run(conn.user_id, conn.calendar_id, ev.id); return "deleted"; }
  const s = when(ev.start), e = when(ev.end);
  if (!s || !e) return "skipped";
  const me = (ev.attendees || []).find((a: any) => a.self);
  const url = meetingUrl(ev);
  const attendees = (ev.attendees || []).filter((a: any) => !a.resource)
    .map((a: any) => ({ email: clip(a.email, 320), name: clip(a.displayName, 200), response: a.responseStatus || null }));
  stmts.upsert.run(`google:${conn.user_id}:${conn.calendar_id}:${ev.id}`, conn.user_id, conn.calendar_id, ev.id,
    clip(ev.summary, 1000) || "(no title)", clip(ev.description, 20000), s.ms, e.ms, s.allDay ? 1 : 0, s.tz || calTz, clip(ev.status, 20),
    url, platformOf(url), clip(ev.organizer?.email, 320), ev.organizer?.self ? 1 : 0, JSON.stringify(attendees), httpUrl(ev.htmlLink),
    clip(ev.updated, 40), JSON.stringify(ev), me?.responseStatus === "declined" ? 1 : 0, Date.now());
  return "upserted";
}

// ---- sync -----------------------------------------------------------------------------------
export type SyncResult = { ok: boolean; mode?: "full" | "incremental"; error?: string };
const EVENTS_PER_PAGE = "250";

async function fullSync(conn: Connection, token: string, attempt = 0): Promise<void> {
  const seen = new Set<string>();
  const timeMin = new Date(Date.now() - WINDOW.pastDays * DAY).toISOString();
  const timeMax = new Date(Date.now() + WINDOW.futureDays * DAY).toISOString();
  let pageToken: string | undefined, nextSyncToken: string | undefined, calTz: string | null = null;
  try {
    do {
      const page = await listEvents(token, conn.calendar_id, { singleEvents: "true", showDeleted: "false", timeMin, timeMax, maxResults: EVENTS_PER_PAGE, conferenceDataVersion: "1", pageToken });
      calTz ||= page.timeZone || null;
      db.transaction(() => { for (const ev of page.items || []) if (applyEvent(conn, ev, calTz) === "upserted") seen.add(ev.id); })();
      pageToken = page.nextPageToken;
      nextSyncToken = page.nextSyncToken;
    } while (pageToken);
  } catch (e) {
    if (e instanceof GoogleGoneError && attempt < 1) return fullSync(conn, token, attempt + 1);   // stale pageToken: start over once
    throw e;
  }
  if (!nextSyncToken) throw new Error("Google did not return a sync token");
  db.transaction(() => {
    // Anything we hold that the full listing no longer contains was deleted/moved away on Google's side.
    const rows = db.query("SELECT google_event_id FROM calendar_events WHERE user_id = ? AND calendar_id = ?").all(conn.user_id, conn.calendar_id) as { google_event_id: string }[];
    for (const r of rows) if (!seen.has(r.google_event_id)) stmts!.del.run(conn.user_id, conn.calendar_id, r.google_event_id);
    db.query("UPDATE google_connections SET sync_token = ? WHERE id = ?").run(nextSyncToken, conn.id);
  })();
}

async function incrementalSync(conn: Connection, token: string): Promise<void> {
  let pageToken: string | undefined, nextSyncToken: string | undefined;
  do {
    // With a syncToken Google forbids timeMin/timeMax/showDeleted=false/orderBy; deletions always come back as status "cancelled".
    const page = await listEvents(token, conn.calendar_id, { syncToken: conn.sync_token!, maxResults: EVENTS_PER_PAGE, conferenceDataVersion: "1", pageToken });
    db.transaction(() => { for (const ev of page.items || []) applyEvent(conn, ev, page.timeZone || null); })();
    pageToken = page.nextPageToken;
    nextSyncToken = page.nextSyncToken;
  } while (pageToken);
  if (!nextSyncToken) throw new Error("Google did not return a sync token");
  db.query("UPDATE google_connections SET sync_token = ? WHERE id = ?").run(nextSyncToken, conn.id);
}

function markNeedsReconnect(connId: number, why: string) {
  tokenCache.delete(connId);
  db.query("UPDATE google_connections SET status = 'needs_reconnect', error = ?, updated_at = ? WHERE id = ?").run(why.slice(0, 300), Date.now(), connId);
  log("google connection", connId, "needs reconnect:", why);
}

async function doSync(connId: number): Promise<SyncResult> {
  let conn = getConnection(connId);
  if (!conn) return { ok: false, error: "not connected" };
  if (conn.status !== "active") return { ok: false, error: "needs reconnect" };
  try {
    let mode: "full" | "incremental" = conn.sync_token ? "incremental" : "full";
    await withAuth(conn, async token => {
      if (conn!.sync_token) {
        try { await incrementalSync(conn!, token); }
        catch (e) {
          if (!(e instanceof GoogleGoneError)) throw e;
          log("google sync token expired for connection", connId, "- full resync");
          db.query("UPDATE google_connections SET sync_token = NULL WHERE id = ?").run(connId);
          mode = "full";
          await fullSync(conn!, token);
        }
      } else await fullSync(conn!, token);
    });
    db.query("UPDATE google_connections SET last_synced_at = ?, error = NULL, updated_at = ? WHERE id = ?").run(Date.now(), Date.now(), connId);
    conn = getConnection(connId)!;
    if (!conn.channel_id) await ensureWatch(conn).catch(e => log("google watch not started:", String((e as Error).message || e)));
    emit("calendar", {});
    return { ok: true, mode };
  } catch (e) {
    if (e instanceof GoogleAuthError) { markNeedsReconnect(connId, "Google access was revoked or expired - reconnect your calendar"); return { ok: false, error: "needs reconnect" }; }
    const msg = String((e as Error).message || e).slice(0, 300);
    db.query("UPDATE google_connections SET error = ?, updated_at = ? WHERE id = ?").run(msg, Date.now(), connId);
    log("google sync failed for connection", connId, msg);
    return { ok: false, error: msg };
  }
}

/** Sync one connection. Syncs never overlap; if one is already waiting, callers share it. */
export function syncConnection(connId: number): Promise<SyncResult> {
  const waiting = queuedSync.get(connId);
  if (waiting) return waiting;
  const p = exclusive(connId, () => { queuedSync.delete(connId); return doSync(connId); });
  queuedSync.set(connId, p);
  return p;
}

/** Fire-and-forget (webhooks, post-connect). */
export function queueSync(connId: number) { syncConnection(connId).catch(e => log("google queueSync", String(e))); }

/** The periodic (1-minute) sync: incremental sync for every active connection (3 at a time). */
export async function syncAllActive(): Promise<void> {
  const ids = (db.query("SELECT id FROM google_connections WHERE status = 'active'").all() as { id: number }[]).map(r => r.id);
  for (let i = 0; i < ids.length; i += 3) await Promise.all(ids.slice(i, i + 3).map(id => syncConnection(id)));
}

// ---- push notification channels ---------------------------------------------------------------
async function createChannel(conn: Connection, token: string) {
  const env = googleEnv();
  const ch = await watchEvents(token, conn.calendar_id, { id: randomUUID(), address: env.webhookUrl, token: env.webhookSecret });
  db.query("UPDATE google_connections SET channel_id = ?, resource_id = ?, channel_expiration = ?, updated_at = ? WHERE id = ?")
    .run(ch.id, ch.resourceId, Number.isFinite(ch.expiration) ? ch.expiration : null, Date.now(), conn.id);
  return ch;
}

export async function ensureWatch(conn: Connection) {
  if (!webhookConfigured()) return;
  await withAuth(conn, token => createChannel(conn, token));
}

/** Hourly: renew channels that expire within 24h. New channel first, then stop the old one. */
export async function renewChannels(): Promise<number> {
  if (!webhookConfigured()) return 0;
  const due = db.query(`SELECT id FROM google_connections WHERE status = 'active' AND (channel_id IS NULL OR channel_expiration IS NULL OR channel_expiration < ?)`)
    .all(Date.now() + DAY) as { id: number }[];
  let n = 0;
  for (const { id } of due) {
    await exclusive(id, async () => {
      const conn = getConnection(id);
      if (!conn || conn.status !== "active") return;
      try {
        const old = { id: conn.channel_id, resourceId: conn.resource_id };
        await withAuth(conn, async token => {
          await createChannel(conn, token);
          if (old.id && old.resourceId) await stopChannel(token, old.id, old.resourceId).catch(e => log("google old channel stop failed:", String((e as Error).message)));
        });
        n++;
      } catch (e) {
        if (e instanceof GoogleAuthError) markNeedsReconnect(id, "Google access was revoked or expired - reconnect your calendar");
        else log("google channel renewal failed for connection", id, String((e as Error).message || e).slice(0, 200));
      }
    });
  }
  return n;
}

// ---- disconnect ---------------------------------------------------------------------------------
/** Stop the watch, revoke the token, then delete tokens, sync state and the user's synced events. Remote failures never block local cleanup. */
export async function disconnectUser(userId: number): Promise<boolean> {
  const conns = connectionsForUser(userId);
  if (!conns.length) return false;
  const first = conns[0];
  try { await revokeToken(decryptSecret(first.encrypted_refresh_token, aad(first.user_id))); }   // one token is shared by every calendar
  catch (e) { log("google disconnect: revoke failed:", String((e as Error).message || e).slice(0, 200)); }
  for (const c of conns) await dropConnection(c.id);
  emit("calendar", {});
  return true;
}

// ---- which calendars are watched -------------------------------------------------------------------
// One google_connections row per watched calendar (same refresh token); "primary" is stored under the id "primary".
export async function listWatchableCalendars(userId: number) {
  const base = connectionForUser(userId);
  if (!base) throw new Error("Google Calendar isn't connected");
  const watched = new Set(connectionsForUser(userId).map(c => c.calendar_id));
  const from = Date.now(), to = from + 7 * DAY;
  const counts = new Map((db.query("SELECT calendar_id, COUNT(*) n FROM calendar_events WHERE user_id = ? AND start >= ? AND start < ? GROUP BY calendar_id").all(userId, from, to) as any[]).map(r => [r.calendar_id, r.n]));
  const row = (id: string, name: string, primary: boolean, role: string, color: string | null) =>
    ({ id, name, primary, role, color, watched: watched.has(id), eventsThisWeek: watched.has(id) ? (counts.get(id) ?? 0) : null });
  let items;
  try { items = await withAuth(base, t => listCalendars(t)); }
  catch (e) {
    // Connected without the calendar-list permission: still connected, just show the calendar we sync (the primary one). More can be unlocked later.
    if (e instanceof GoogleHttpError) return { calendars: [row("primary", base.google_email, true, "owner", null)], canListMore: false };
    throw e;
  }
  const calendars = items.filter(c => !c.deleted).map(c => row(c.primary ? "primary" : c.id, c.summaryOverride || c.summary || c.id, !!c.primary, c.accessRole || "reader", c.backgroundColor || null))
    .sort((a, b) => Number(b.primary) - Number(a.primary));
  return { calendars, canListMore: true };
}

/** Make exactly `ids` the watched calendars: add connections (and sync them), drop the rest with their events. */
export async function setWatchedCalendars(userId: number, ids: string[]) {
  const all = (await listWatchableCalendars(userId)).calendars;
  const valid = new Set(all.map(c => c.id));
  const want = [...new Set(ids)].filter(id => valid.has(id));
  if (!want.length) throw new Error("Watch at least one calendar");
  const have = connectionsForUser(userId);
  const base = have[0];
  const refresh = decryptSecret(base.encrypted_refresh_token, aad(userId));
  for (const id of want) if (!have.some(c => c.calendar_id === id)) queueSync(saveConnection(userId, base.google_email, refresh, id).id);
  for (const c of have) if (!want.includes(c.calendar_id)) await dropConnection(c.id);
  emit("calendar", {});
}

async function dropConnection(id: number) {
  await exclusive(id, async () => {
    const c = getConnection(id); if (!c) return;
    if (c.status === "active" && c.channel_id && c.resource_id) {
      try { await stopChannel(await accessToken(c), c.channel_id, c.resource_id); } catch (e) { log("google unwatch: channels.stop failed:", String((e as Error).message || e).slice(0, 200)); }
    }
    db.transaction(() => {
      db.query("DELETE FROM calendar_events WHERE user_id = ? AND calendar_id = ?").run(c.user_id, c.calendar_id);
      db.query("DELETE FROM google_connections WHERE id = ?").run(c.id);
    })();
    tokenCache.delete(c.id);
  });
}

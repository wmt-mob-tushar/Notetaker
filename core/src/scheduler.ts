// Calendar-driven reminders + auto-join.
import path from "node:path";
import fs from "node:fs";
import { MEETINGS } from "./config.ts";
import { db, getSettings, insertMeeting } from "./db.ts";
import { emit, log } from "./events.ts";
import { syncCalendar, googleAccount } from "./google.ts";
import { startBot } from "./bot.ts";

export function newMeetingId(title: string) {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "meeting";
  return `${stamp}-${slug}-${Math.random().toString(36).slice(2, 6)}`;
}

export function meetingDir(id: string) {
  const dir = path.join(MEETINGS, id);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function shouldAutoJoin(ev: any): boolean {
  if (ev.auto_join === 1) return true;
  if (ev.auto_join === 0) return false;
  const s = getSettings();
  if (!ev.meeting_url || ev.platform !== "google_meet" || ev.declined) return false;
  const title = String(ev.title || "").toLowerCase();
  if (s.excludeKeywords.some(k => k && title.includes(k.toLowerCase()))) return false;
  if (s.autoJoin === "off") return false;
  if (s.autoJoin === "hosted") return !!ev.is_organizer;
  if (s.autoJoin === "external") {
    const mine = (googleAccount().email || "").split("@")[1];
    const att = JSON.parse(ev.attendees || "[]") as any[];
    return att.some(a => a.email && mine && !a.email.endsWith("@" + mine));
  }
  return true;
}

/**
 * Calendar events (any signed-in user's) that use this Google Meet code and are happening now or within 15 minutes, and that
 * don't already have a live bot meeting. Lets a pasted link get connected to its calendar entry (title, attendees, notes link).
 */
export function matchCalendarEvents(url: string, at = Date.now()): any[] {
  const code = /meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})/i.exec(url)?.[1]?.toLowerCase();
  if (!code) return [];
  return db.query(`SELECT * FROM calendar_events WHERE user_id IS NOT NULL AND meeting_url LIKE ? AND end > ? AND start < ?
      AND (meeting_id IS NULL OR meeting_id IN (SELECT id FROM meetings WHERE status = 'failed')) ORDER BY start`)
    .all(`https://meet.google.com/${code}%`, at, at + 15 * 60_000) as any[];
}

/** Create a meeting row for a calendar event (or a pasted link) and launch the bot. */
export async function sendBot(opts: { title: string; url: string; eventId?: string; start?: number; end?: number; attendees?: any[] }) {
  // A pasted link has no event attached: connect it to the matching calendar entry so the Calendar page shows the bot and the notes.
  const matches = opts.eventId ? [] : matchCalendarEvents(opts.url);
  const ev = matches[0];
  if (ev) {
    if (!opts.title || opts.title === "Google Meet") opts.title = ev.title;
    opts.eventId = ev.id; opts.start ||= ev.start; opts.end ||= ev.end;
    opts.attendees ||= JSON.parse(ev.attendees || "[]");
  }
  const id = newMeetingId(opts.title);
  insertMeeting({
    id, title: opts.title, source: "bot", platform: "google_meet", meeting_url: opts.url,
    calendar_event_id: opts.eventId || null, scheduled_start: opts.start || Date.now(), scheduled_end: opts.end || null,
    status: "scheduled", dir: meetingDir(id), attendees: opts.attendees || [],
  });
  if (opts.eventId) db.query("UPDATE calendar_events SET meeting_id = ? WHERE id = ?").run(id, opts.eventId);
  for (const m of matches.slice(1)) db.query("UPDATE calendar_events SET meeting_id = ? WHERE id = ?").run(id, m.id);   // same meeting on other users' calendars
  emit("meeting", { id });
  await startBot(id);
  return id;
}

/** Events a signed-in user switched the bot on for join this many seconds before they start. */
export const USER_JOIN_LEAD_SEC = 120;

/**
 * Reminders + auto-join for upcoming events.
 *  - legacy local account (user_id NULL): driven by the global auto-join settings, with reminders.
 *  - signed-in users' events: only when that user enabled the bot on the event (auto_join = 1), 2 min before start.
 *    No reminders are broadcast for these (the SSE stream is shared by every client).
 */
export async function runAutoJoin(send: typeof sendBot = sendBot, at = Date.now()) {
  const s = getSettings();
  const legacyHorizon = Math.max(s.reminderMinutes, 1) * 60_000 + 30_000;
  const horizon = Math.max(legacyHorizon, USER_JOIN_LEAD_SEC * 1000 + 30_000);
  const upcoming = db.query("SELECT * FROM calendar_events WHERE (user_id IS NULL OR auto_join = 1) AND start BETWEEN ? AND ? AND declined = 0 ORDER BY start")
    .all(at - 10 * 60_000, at + horizon) as any[];
  for (const ev of upcoming) {
    const mine = ev.user_id != null;
    if (!mine && ev.start > at + legacyHorizon) continue;
    const auto = mine ? ev.auto_join === 1 && ev.platform === "google_meet" && !!ev.meeting_url : shouldAutoJoin(ev);
    if (!mine && !ev.reminded && ev.start > at) {
      db.query("UPDATE calendar_events SET reminded = 1 WHERE id = ?").run(ev.id);
      emit("reminder", {
        eventId: ev.id, title: ev.title, start: ev.start, meetingUrl: ev.meeting_url, platform: ev.platform, autoJoin: auto,
        text: auto ? `${s.botName} will join in ${Math.max(1, Math.round((ev.start - at) / 60000))} min` : `Starts in ${Math.max(1, Math.round((ev.start - at) / 60000))} min`,
      });
    }
    const leadMs = (mine ? USER_JOIN_LEAD_SEC : s.joinBeforeSec) * 1000;
    if (auto && !ev.meeting_id && at >= ev.start - leadMs && at < (ev.end || ev.start + 3600e3)) {
      log("auto-joining", ev.title);
      try {
        await send({ title: ev.title, url: ev.meeting_url, eventId: ev.id, start: ev.start, end: ev.end, attendees: JSON.parse(ev.attendees || "[]") });
      } catch (e) { log("auto-join failed", e); }
    }
  }
}

let lastSync = 0;
async function tick() {
  if (Date.now() - lastSync > 120_000) {
    lastSync = Date.now();
    try { if (await syncCalendar()) emit("calendar", {}); } catch (e) { log("calendar:", String(e)); }
  }
  await runAutoJoin();
}

export function startScheduler() {
  setInterval(() => tick().catch(e => log("scheduler", e)), 20_000);
  setTimeout(() => tick().catch(() => {}), 3000);
}

export function forceSync() { lastSync = 0; return tick(); }

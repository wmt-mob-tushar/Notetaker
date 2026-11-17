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

/** Create a meeting row for a calendar event (or a pasted link) and launch the bot. */
export async function sendBot(opts: { title: string; url: string; eventId?: string; start?: number; end?: number; attendees?: any[] }) {
  const id = newMeetingId(opts.title);
  insertMeeting({
    id, title: opts.title, source: "bot", platform: "google_meet", meeting_url: opts.url,
    calendar_event_id: opts.eventId || null, scheduled_start: opts.start || Date.now(), scheduled_end: opts.end || null,
    status: "scheduled", dir: meetingDir(id), attendees: opts.attendees || [],
  });
  if (opts.eventId) db.query("UPDATE calendar_events SET meeting_id = ? WHERE id = ?").run(id, opts.eventId);
  emit("meeting", { id });
  await startBot(id);
  return id;
}

let lastSync = 0;
async function tick() {
  const s = getSettings();
  if (Date.now() - lastSync > 120_000) {
    lastSync = Date.now();
    try { if (await syncCalendar()) emit("calendar", {}); } catch (e) { log("calendar:", String(e)); }
  }
  const now = Date.now();
  const upcoming = db.query("SELECT * FROM calendar_events WHERE user_id IS NULL AND start BETWEEN ? AND ? AND declined = 0 ORDER BY start")
    .all(now - 10 * 60_000, now + Math.max(s.reminderMinutes, 1) * 60_000 + 30_000) as any[];
  for (const ev of upcoming) {
    const auto = shouldAutoJoin(ev);
    if (!ev.reminded && ev.start > now) {
      db.query("UPDATE calendar_events SET reminded = 1 WHERE id = ?").run(ev.id);
      emit("reminder", {
        eventId: ev.id, title: ev.title, start: ev.start, meetingUrl: ev.meeting_url, platform: ev.platform, autoJoin: auto,
        text: auto ? `${s.botName} will join in ${Math.max(1, Math.round((ev.start - now) / 60000))} min` : `Starts in ${Math.max(1, Math.round((ev.start - now) / 60000))} min`,
      });
    }
    if (auto && !ev.meeting_id && now >= ev.start - s.joinBeforeSec * 1000 && now < (ev.end || ev.start + 3600e3)) {
      log("auto-joining", ev.title);
      try {
        await sendBot({ title: ev.title, url: ev.meeting_url, eventId: ev.id, start: ev.start, end: ev.end, attendees: JSON.parse(ev.attendees || "[]") });
      } catch (e) { log("auto-join failed", e); }
    }
  }
}

export function startScheduler() {
  setInterval(() => tick().catch(e => log("scheduler", e)), 20_000);
  setTimeout(() => tick().catch(() => {}), 3000);
}

export function forceSync() { lastSync = 0; return tick(); }

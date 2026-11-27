// Who gets the bot? Shared by the scheduler (decides when to send it) and the Calendar API (shows the on/off switch).
import { db, getSettings } from "./db.ts";
import { googleAccount } from "./google.ts";

/**
 * The bot is ON by default for every Google Meet meeting the user hasn't declined. The per-meeting switch overrides it:
 * auto_join = 0 (user turned it off) -> never, auto_join = 1 (user turned it on) -> always,
 * NULL (untouched) -> the global rules in Settings (all / hosted / external / off, minus excluded keywords such as "lunch").
 * `ownerEmail` is the calendar owner, used by the "external" rule; the legacy local account falls back to the connected Google account.
 */
export function shouldAutoJoin(ev: any, ownerEmail?: string | null): boolean {
  if (ev.auto_join === 0) return false;
  if (ev.auto_join === 1) return true;
  const s = getSettings();
  if (!ev.meeting_url || ev.platform !== "google_meet" || ev.declined) return false;
  const title = String(ev.title || "").toLowerCase();
  if (s.excludeKeywords.some(k => k && title.includes(k.toLowerCase()))) return false;
  if (s.autoJoin === "off") return false;
  if (s.autoJoin === "hosted") return !!ev.is_organizer;
  if (s.autoJoin === "external") {
    const mine = ((ownerEmail || googleAccount().email || "") as string).split("@")[1];
    const att = (typeof ev.attendees === "string" ? JSON.parse(ev.attendees || "[]") : ev.attendees || []) as any[];
    return att.some(a => a.email && mine && !a.email.endsWith("@" + mine));
  }
  return true;
}

/** A bot already sent (and not failed) to this exact meeting link in the last 4 hours: several attendees' calendars share one meeting, so only one bot may join. */
export function findActiveBotMeeting(url: string, at = Date.now()): string | null {
  if (!url) return null;
  const r = db.query(`SELECT id FROM meetings WHERE source = 'bot' AND meeting_url = ? AND status != 'failed' AND created_at > ? ORDER BY created_at DESC LIMIT 1`)
    .get(url, at - 4 * 3600e3) as { id: string } | null;
  return r?.id ?? null;
}

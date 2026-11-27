// SQLite (bun:sqlite, WAL) shared by the core and the MCP server.
import { Database } from "bun:sqlite";
import { DB_PATH, DEFAULT_SETTINGS, type Settings } from "./config.ts";
import { runMigrations } from "./migrations.ts";

export const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source TEXT NOT NULL,              -- bot | local | inperson | upload
  platform TEXT,                     -- google_meet | zoom | teams | null
  meeting_url TEXT,
  calendar_event_id TEXT,
  scheduled_start INTEGER, scheduled_end INTEGER,
  status TEXT NOT NULL,              -- scheduled joining waiting_room recording finalizing transcribing summarizing ready failed
  status_detail TEXT,
  error TEXT,
  started_at INTEGER, ended_at INTEGER, duration_sec REAL,
  dir TEXT NOT NULL,
  video_file TEXT, audio_file TEXT,
  language TEXT, engines TEXT, warnings TEXT,
  attendees TEXT,                    -- JSON [{name,email}]
  container TEXT, vnc_port INTEGER,
  stt_job TEXT, stt_progress REAL, stt_eta INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS transcripts (
  meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  json TEXT NOT NULL, text TEXT NOT NULL, speakers TEXT, updated_at INTEGER
);
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(meeting_id UNINDEXED, title, body, tokenize='unicode61');
CREATE TABLE IF NOT EXISTS summaries (
  meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  template TEXT, overview TEXT, key_points TEXT, decisions TEXT, topics TEXT, mom TEXT,
  next_steps TEXT, sentiment TEXT, model TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS action_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  task TEXT NOT NULL, owner TEXT, due TEXT, quote_ts REAL, priority TEXT,
  done INTEGER NOT NULL DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY, provider TEXT, title TEXT, start INTEGER, end INTEGER,
  meeting_url TEXT, platform TEXT, organizer TEXT, is_organizer INTEGER, attendees TEXT,
  declined INTEGER DEFAULT 0, auto_join INTEGER, meeting_id TEXT, reminded INTEGER DEFAULT 0, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS emails (
  meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  subject TEXT, html TEXT, recipients TEXT, status TEXT, sent_at INTEGER, error TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
`);
runMigrations(db);

export const now = () => Date.now();

export function getSettings(): Settings {
  const rows = db.query("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const s: any = { ...DEFAULT_SETTINGS };
  for (const r of rows) try { s[r.key] = JSON.parse(r.value); } catch {}
  return s;
}

export function putSettings(patch: Partial<Settings>) {
  const q = db.query("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  for (const [k, v] of Object.entries(patch)) if (k in DEFAULT_SETTINGS) q.run(k, JSON.stringify(v));
}

export type Meeting = Record<string, any>;
const JSON_COLS = ["engines", "warnings", "attendees"];

export function parseMeeting(m: any): Meeting | null {
  if (!m) return null;
  for (const c of JSON_COLS) if (typeof m[c] === "string") try { m[c] = JSON.parse(m[c]); } catch {}
  return m;
}

export function getMeeting(id: string) {
  return parseMeeting(db.query("SELECT * FROM meetings WHERE id = ?").get(id));
}

export function updateMeeting(id: string, patch: Record<string, unknown>) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const vals = keys.map(k => (JSON_COLS.includes(k) && patch[k] !== null && typeof patch[k] !== "string") ? JSON.stringify(patch[k]) : patch[k] as any);
  db.query(`UPDATE meetings SET ${keys.map(k => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(...vals, now(), id);
}

export function insertMeeting(m: Record<string, unknown>) {
  const row = { created_at: now(), updated_at: now(), ...m };
  for (const c of JSON_COLS) if (row[c] && typeof row[c] !== "string") row[c] = JSON.stringify(row[c]);
  const keys = Object.keys(row);
  db.query(`INSERT INTO meetings (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...keys.map(k => row[k] as any));
}

export function indexForSearch(id: string, title: string, body: string) {
  db.query("DELETE FROM search_fts WHERE meeting_id = ?").run(id);
  db.query("INSERT INTO search_fts(meeting_id, title, body) VALUES(?, ?, ?)").run(id, title, body);
}

// Versioned schema migrations. Each migration runs once, in a transaction, and is recorded in schema_migrations.
// To add one: append to MIGRATIONS with the next id. Never edit a migration that has shipped.
import type { Database } from "bun:sqlite";

export const MIGRATIONS: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: "multi-user google calendar sync",
    sql: `
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                       -- sha256 of the cookie token (the raw token is never stored)
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE google_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  google_email TEXT NOT NULL,
  encrypted_refresh_token TEXT NOT NULL,     -- AES-256-GCM, see crypto.ts
  calendar_id TEXT NOT NULL DEFAULT 'primary',
  sync_token TEXT,
  channel_id TEXT,
  resource_id TEXT,
  channel_expiration INTEGER,                -- epoch ms (UTC)
  last_synced_at INTEGER,                    -- epoch ms (UTC)
  status TEXT NOT NULL DEFAULT 'active',     -- active | needs_reconnect
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, calendar_id)
);
CREATE UNIQUE INDEX google_connections_channel ON google_connections(channel_id) WHERE channel_id IS NOT NULL;

-- calendar_events already exists (single-user local sync). Extend it instead of creating a second events table,
-- so synced events keep working with meeting_id (link to WMT Notetaker meetings) and the scheduler.
-- Existing columns reused: title, start/end (epoch ms UTC), meeting_url, organizer (= organizer email),
-- is_organizer, attendees (JSON), meeting_id, updated_at (local write time).
ALTER TABLE calendar_events ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;  -- NULL = legacy local account
ALTER TABLE calendar_events ADD COLUMN calendar_id TEXT;
ALTER TABLE calendar_events ADD COLUMN google_event_id TEXT;
ALTER TABLE calendar_events ADD COLUMN description TEXT;
ALTER TABLE calendar_events ADD COLUMN all_day INTEGER NOT NULL DEFAULT 0;
ALTER TABLE calendar_events ADD COLUMN timezone TEXT;                 -- original IANA timezone of the event
ALTER TABLE calendar_events ADD COLUMN status TEXT;                   -- confirmed | tentative
ALTER TABLE calendar_events ADD COLUMN html_link TEXT;
ALTER TABLE calendar_events ADD COLUMN updated_at_google TEXT;        -- Google's "updated" timestamp (RFC 3339)
ALTER TABLE calendar_events ADD COLUMN raw TEXT;                      -- full Google event JSON
-- NULL user_id rows (legacy) are distinct in a unique index, so they never collide.
CREATE UNIQUE INDEX calendar_events_user_event ON calendar_events(user_id, calendar_id, google_event_id);
CREATE INDEX calendar_events_user_start ON calendar_events(user_id, start);
`,
  },
];

export function runMigrations(db: Database) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)");
  const done = new Set((db.query("SELECT id FROM schema_migrations").all() as { id: number }[]).map(r => r.id));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.query("INSERT INTO schema_migrations(id, name, applied_at) VALUES(?,?,?)").run(m.id, m.name, Date.now());
    })();
  }
}

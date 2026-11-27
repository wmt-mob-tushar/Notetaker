// Users + cookie sessions. Users are created by Google sign-in (see gcal-routes.ts); there are no passwords.
// The session cookie holds a random token; only its sha256 is stored, so a leaked DB can't be used to log in.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "./db.ts";

export const SESSION_COOKIE = "wmt_session";
export const SESSION_DAYS = 30;

export type User = { id: number; google_sub: string; email: string; name: string | null; created_at: number };

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch {} }
  }
  return out;
}

export function setCookie(name: string, value: string, o: { maxAge: number; secure: boolean; path?: string }) {
  return `${name}=${encodeURIComponent(value)}; Path=${o.path || "/"}; Max-Age=${o.maxAge}; HttpOnly; SameSite=Lax${o.secure ? "; Secure" : ""}`;
}
export const clearCookie = (name: string, secure: boolean, path = "/") => setCookie(name, "", { maxAge: 0, secure, path });

export function safeEqual(a: string, b: string): boolean {
  const x = createHash("sha256").update(a).digest(), y = createHash("sha256").update(b).digest();   // equal length for timingSafeEqual
  return timingSafeEqual(x, y) && a.length === b.length;
}

const hash = (t: string) => createHash("sha256").update(t).digest("hex");

export function upsertUser(sub: string, email: string, name: string | null): User {
  db.query(`INSERT INTO users(google_sub, email, name, created_at) VALUES(?,?,?,?)
    ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email, name = excluded.name`).run(sub, email, name, Date.now());
  return db.query("SELECT * FROM users WHERE google_sub = ?").get(sub) as User;
}

export function createSession(userId: number): { token: string; maxAgeSec: number } {
  const token = randomBytes(32).toString("base64url");
  const maxAgeSec = SESSION_DAYS * 86400;
  db.query("INSERT INTO sessions(id, user_id, created_at, expires_at) VALUES(?,?,?,?)").run(hash(token), userId, Date.now(), Date.now() + maxAgeSec * 1000);
  return { token, maxAgeSec };
}

export function currentUser(req: Request): User | null {
  const token = parseCookies(req.headers.get("cookie"))[SESSION_COOKIE];
  if (!token) return null;
  return (db.query(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?`)
    .get(hash(token), Date.now()) as User | null) || null;
}

export function destroySession(req: Request) {
  const token = parseCookies(req.headers.get("cookie"))[SESSION_COOKIE];
  if (token) db.query("DELETE FROM sessions WHERE id = ?").run(hash(token));
}

export function purgeExpiredSessions() { db.query("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now()); }

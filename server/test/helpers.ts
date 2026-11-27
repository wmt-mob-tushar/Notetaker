// Shared test helpers: a fake Google (token + Calendar API) installed over globalThis.fetch, DB reset, fixtures.
import { db } from "../src/db.ts";
import { retry, sleeper } from "../src/gcal-api.ts";
import { saveConnection, type Connection } from "../src/gcal-sync.ts";
import { upsertUser, createSession, SESSION_COOKIE } from "../src/auth.ts";
import { resetRateLimits } from "../src/ratelimit.ts";

export type Call = { method: string; url: URL; body: string; headers: Headers };
export type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

export const reply = (body: unknown, status = 200, headers: Record<string, string> = {}): Reply => ({ status, body, headers });
const toResponse = (r: Reply) => new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json", ...(r.headers || {}) } });

export class FakeGoogle {
  calls: Call[] = [];
  /** events.list. `n` = how many list calls have been made so far (1-based). */
  list: (u: URL, n: number) => Reply | Promise<Reply> = () => reply({ items: [], nextSyncToken: "tok" });
  token: (grant: string, body: URLSearchParams) => Reply = () => reply({ access_token: "access-token", expires_in: 3600 });
  watchN = 0;
  private okWatch = (body: any): Reply => reply({ id: body.id, resourceId: `res-${++this.watchN}`, expiration: String(Date.now() + 7 * 86400e3) });
  watch: (body: any) => Reply = this.okWatch;
  private orig = globalThis.fetch;

  install() {
    retry.baseMs = 0;
    sleeper.sleep = async () => {};
    globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const body = init.body ? String(init.body) : "";
      const call: Call = { method: init.method || "GET", url, body, headers: new Headers(init.headers as any) };
      this.calls.push(call);
      let r: Reply;
      if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") { const p = new URLSearchParams(body); r = this.token(p.get("grant_type") || "", p); }
      else if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/revoke") r = reply({});
      else if (url.pathname.endsWith("/events/watch")) r = this.watch(JSON.parse(body));
      else if (url.pathname.endsWith("/channels/stop")) r = reply({});
      else if (url.pathname.endsWith("/events")) r = await this.list(url, this.listCalls().length);
      else r = reply({ error: { message: `unexpected ${url}` } }, 500);
      return toResponse(r);
    }) as typeof fetch;
    return this;
  }
  restore() { globalThis.fetch = this.orig; }
  reset() { this.calls = []; this.watchN = 0; this.watch = this.okWatch; this.list = () => reply({ items: [], nextSyncToken: "tok" }); this.token = () => reply({ access_token: "access-token", expires_in: 3600 }); }
  listCalls() { return this.calls.filter(c => c.url.pathname.endsWith("/events") && c.method === "GET"); }
  to(suffix: string) { return this.calls.filter(c => c.url.pathname.endsWith(suffix)); }
}

export function resetDb() {
  for (const t of ["calendar_events", "google_connections", "sessions", "users"]) db.exec(`DELETE FROM ${t}`);
  resetRateLimits();
}

let n = 0;
export function makeUser(email = `user${++n}@example.com`) {
  const user = upsertUser(`sub-${email}`, email, "Test User");
  const conn = saveConnection(user.id, email, `refresh-token-${email}`);
  const s = createSession(user.id);
  return { user, conn, cookie: `${SESSION_COOKIE}=${s.token}` };
}

export const refreshConn = (c: Connection) => db.query("SELECT * FROM google_connections WHERE id = ?").get(c.id) as Connection;
export const eventsOf = (userId: number) => db.query("SELECT * FROM calendar_events WHERE user_id = ? ORDER BY start").all(userId) as any[];

export function gEvent(id: string, o: Record<string, any> = {}) {
  return {
    id, status: "confirmed", summary: `Event ${id}`, updated: "2026-11-01T00:00:00.000Z",
    start: { dateTime: "2026-12-01T10:00:00+05:30", timeZone: "Asia/Kolkata" }, end: { dateTime: "2026-12-01T11:00:00+05:30", timeZone: "Asia/Kolkata" },
    hangoutLink: "https://meet.google.com/abc-defg-hij", htmlLink: `https://calendar.google.com/event?eid=${id}`,
    organizer: { email: "boss@example.com", self: true },
    attendees: [{ email: "a@example.com", responseStatus: "accepted" }, { email: "b@example.com", displayName: "B", responseStatus: "needsAction" }, { email: "room@x.com", resource: true }],
    ...o,
  };
}

export async function waitFor(cond: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error("waitFor timed out"); await new Promise(r => setTimeout(r, 5)); }
}
export const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

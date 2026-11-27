import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { db } from "../src/db.ts";
import { decryptSecret } from "../src/crypto.ts";
import { handleGoogleRoute } from "../src/gcal-routes.ts";
import { CAL_SCOPE, LIST_SCOPE } from "../src/gcal-api.ts";
import { FakeGoogle, gEvent, makeUser, refreshConn, reply, resetDb, tick, waitFor } from "./helpers.ts";

const g = new FakeGoogle().install();
afterAll(() => g.restore());
beforeEach(() => { resetDb(); g.reset(); });

const BASE = "https://notes.test";
const call = (path: string, init: RequestInit & { ip?: string } = {}) => {
  const req = new Request(BASE + path, init);
  return handleGoogleRoute(req, new URL(req.url), init.ip || "1.2.3.4");
};
const hook = (headers: Record<string, string>, ip?: string) => call("/api/google/webhook", { method: "POST", headers, ip });
const SECRET = "test-webhook-secret";

describe("webhook", () => {
  async function withChannel() {
    const m = makeUser();
    db.query("UPDATE google_connections SET channel_id='ch-1', resource_id='res-1', sync_token='tok' WHERE id=?").run(m.conn.id);
    return m;
  }

  test("rejects a missing or wrong X-Goog-Channel-Token and does not sync", async () => {
    await withChannel();
    const bad: Record<string, string>[] = [
      { "x-goog-channel-id": "ch-1", "x-goog-resource-state": "exists" },
      { "x-goog-channel-id": "ch-1", "x-goog-resource-state": "exists", "x-goog-channel-token": "wrong" },
      { "x-goog-channel-id": "ch-1", "x-goog-resource-state": "exists", "x-goog-channel-token": SECRET + "x" },
      { "x-goog-channel-id": "ch-1", "x-goog-resource-state": "exists", "x-goog-channel-token": "" },
    ];
    for (const headers of bad) expect((await hook(headers))!.status).toBe(403);
    await tick(50);
    expect(g.calls).toHaveLength(0);
  });

  test("accepts the right token, answers 200 immediately and syncs in the background", async () => {
    const { conn, user } = await withChannel();
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    g.list = async () => { await gate; return reply({ nextSyncToken: "tok2", items: [gEvent("pushed")] }); };

    const res = await hook({ "x-goog-channel-id": "ch-1", "x-goog-resource-id": "res-1", "x-goog-resource-state": "exists", "x-goog-channel-token": SECRET });
    expect(res!.status).toBe(200);                                         // returned while the sync is still blocked
    await waitFor(() => g.listCalls().length === 1);
    expect(refreshConn(conn).sync_token).toBe("tok");
    release();
    await waitFor(() => refreshConn(conn).sync_token === "tok2");
    expect(db.query("SELECT google_event_id g FROM calendar_events WHERE user_id = ?").all(user.id)).toEqual([{ g: "pushed" }]);
    expect(g.listCalls()[0].url.searchParams.get("syncToken")).toBe("tok");   // incremental
  });

  test("ignores the initial 'sync' notification", async () => {
    await withChannel();
    const res = await hook({ "x-goog-channel-id": "ch-1", "x-goog-resource-state": "sync", "x-goog-channel-token": SECRET });
    expect(res!.status).toBe(200);
    await tick(50);
    expect(g.calls).toHaveLength(0);
  });

  test("unknown channel, mismatched resource id, or needs_reconnect connection: 200 and no sync", async () => {
    const { conn } = await withChannel();
    const h = { "x-goog-resource-state": "exists", "x-goog-channel-token": SECRET };
    expect((await hook({ ...h, "x-goog-channel-id": "nope" }))!.status).toBe(200);
    expect((await hook({ ...h, "x-goog-channel-id": "ch-1", "x-goog-resource-id": "other" }))!.status).toBe(200);
    db.query("UPDATE google_connections SET status='needs_reconnect' WHERE id=?").run(conn.id);
    expect((await hook({ ...h, "x-goog-channel-id": "ch-1", "x-goog-resource-id": "res-1" }))!.status).toBe(200);
    await tick(50);
    expect(g.calls).toHaveLength(0);
  });

  test("is rate limited per IP", async () => {
    const h = { "x-goog-channel-token": SECRET, "x-goog-resource-state": "sync", "x-goog-channel-id": "c" };
    let limited = 0;
    for (let i = 0; i < 320; i++) if ((await hook(h, "9.9.9.9"))!.status === 429) limited++;
    expect(limited).toBe(20);
    expect((await hook(h, "8.8.8.8"))!.status).toBe(200);
  });

  test("GET is not a webhook", async () => {
    expect(await call("/api/google/webhook")).toBeNull();
  });
});

describe("connect + callback", () => {
  const cookieValue = (res: Response, name: string) => (res.headers.getSetCookie().find(c => c.startsWith(name + "=")) || "").split(";")[0].slice(name.length + 1);

  function idToken(claims: Record<string, unknown> = {}) {
    const p = { iss: "https://accounts.google.com", aud: process.env.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600, sub: "g-123", email: "New.User@Example.com", email_verified: true, name: "New User", ...claims };
    return `x.${Buffer.from(JSON.stringify(p)).toString("base64url")}.y`;
  }
  const tokens = (o: Record<string, unknown> = {}) => reply({ access_token: "at", refresh_token: "1//new-refresh", expires_in: 3600, scope: `openid email profile ${CAL_SCOPE} ${LIST_SCOPE}`, id_token: idToken(), ...o });

  async function startFlow() {
    const res = (await call("/api/google/connect"))!;
    const state = cookieValue(res, "wmt_oauth_state");
    return { res, state, cookie: `wmt_oauth_state=${state}` };
  }

  test("connect redirects to Google with offline access, consent prompt, granted scopes and a CSRF state cookie", async () => {
    const { res, state } = await startFlow();
    expect(res.status).toBe(302);
    const u = new URL(res.headers.get("location")!);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: "https://notes.test/api/google/callback", response_type: "code",
      access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
    });
    expect(u.searchParams.get("scope")!.split(" ")).toEqual(["openid", "email", "profile", CAL_SCOPE, LIST_SCOPE]);
    expect(state.length).toBeGreaterThanOrEqual(24);
    const setCookie = res.headers.getSetCookie().find(c => c.startsWith("wmt_oauth_state="))!;
    expect(setCookie).toMatch(/HttpOnly/); expect(setCookie).toMatch(/SameSite=Lax/); expect(setCookie).toMatch(/Secure/); expect(setCookie).toMatch(/Max-Age=600/);
  });

  test("connect is rate limited", async () => {
    let limited = 0;
    for (let i = 0; i < 13; i++) if ((await call("/api/google/connect", { ip: "7.7.7.7" }))!.status === 429) limited++;
    expect(limited).toBe(3);
  });

  test("callback rejects a missing or mismatched state and never exchanges the code", async () => {
    const { state } = await startFlow();
    for (const [q, cookie] of [
      [`code=c&state=${state}`, ""],                                    // no cookie
      [`code=c&state=attacker`, `wmt_oauth_state=${state}`],            // forged state
      [`code=c`, `wmt_oauth_state=${state}`],                           // no state
    ] as const) {
      const res = (await call(`/api/google/callback?${q}`, { headers: { cookie } }))!;
      expect(res.status).toBe(400);
    }
    expect(g.to("/token")).toHaveLength(0);
    expect(db.query("SELECT COUNT(*) n FROM users").get()).toEqual({ n: 0 });
  });

  test("callback without a refresh token shows a clear reconnect error and stores nothing", async () => {
    const { state, cookie } = await startFlow();
    g.token = () => tokens({ refresh_token: undefined });
    const res = (await call(`/api/google/callback?code=abc&state=${state}`, { headers: { cookie } }))!;
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("Reconnect"); expect(html).toContain("refresh token"); expect(html).toContain("/api/google/connect");
    expect(db.query("SELECT COUNT(*) n FROM google_connections").get()).toEqual({ n: 0 });
    expect(db.query("SELECT COUNT(*) n FROM users").get()).toEqual({ n: 0 });
    expect(res.headers.getSetCookie().some(c => c.startsWith("wmt_session="))).toBe(false);
  });

  test("callback refuses when the calendar scope was not granted", async () => {
    const { state, cookie } = await startFlow();
    g.token = () => tokens({ scope: "openid email profile" });
    const res = (await call(`/api/google/callback?code=abc&state=${state}`, { headers: { cookie } }))!;
    expect(res.status).toBe(400);
    expect(db.query("SELECT COUNT(*) n FROM google_connections").get()).toEqual({ n: 0 });
  });

  test("callback rejects an id_token for another client", async () => {
    const { state, cookie } = await startFlow();
    g.token = () => tokens({ id_token: idToken({ aud: "someone-else" }) });
    expect((await call(`/api/google/callback?code=abc&state=${state}`, { headers: { cookie } }))!.status).toBe(502);
  });

  test("desktop hand-off: the browser is not signed in; the desktop window claims the session once with its nonce", async () => {
    const nonce = "n".repeat(32);
    const start = (await call(`/api/google/connect?desktop=${nonce}`))!;
    const state = cookieValue(start, "wmt_oauth_state");
    expect(cookieValue(start, "wmt_desktop")).toBe(nonce);
    g.token = grant => grant === "authorization_code" ? tokens() : reply({ access_token: "at2", expires_in: 3600 });
    g.list = () => reply({ nextSyncToken: "t1", items: [] });
    const cb = (await call(`/api/google/callback?code=abc&state=${state}`, { headers: { cookie: `wmt_oauth_state=${state}; wmt_desktop=${nonce}` } }))!;
    expect(cb.status).toBe(200);
    expect(cb.headers.getSetCookie().some(c => c.startsWith("wmt_session=") && !/Max-Age=0/.test(c))).toBe(false);   // not signed in here
    expect(await cb.text()).toContain("go back to the Cadence window");

    expect(await (await call(`/api/google/desktop-claim?nonce=${"x".repeat(32)}`))!.json()).toEqual({ ok: false });   // wrong nonce
    const claim = (await call(`/api/google/desktop-claim?nonce=${nonce}`))!;
    expect(await claim.json()).toEqual({ ok: true });
    expect(claim.headers.getSetCookie().some(c => c.startsWith("wmt_session=") && /HttpOnly/.test(c))).toBe(true);
    expect(await (await call(`/api/google/desktop-claim?nonce=${nonce}`))!.json()).toEqual({ ok: false });             // single use
  });

  test("after setup is finished the callback returns to the calendar page", async () => {
    const { putSettings } = await import("../src/db.ts");
    putSettings({ onboarded: true });
    try {
      const { state, cookie } = await startFlow();
      g.token = grant => grant === "authorization_code" ? tokens() : reply({ access_token: "at2", expires_in: 3600 });
      g.list = () => reply({ nextSyncToken: "t1", items: [] });
      const res = (await call(`/api/google/callback?code=abc&state=${state}`, { headers: { cookie } }))!;
      expect(res.headers.get("location")).toBe("https://notes.test/#/calendar?google=connected");
    } finally { putSettings({ onboarded: false }); }
  });

  test("success: creates user + session, stores the token encrypted, and starts the first sync", async () => {
    const { state, cookie } = await startFlow();
    g.token = grant => grant === "authorization_code" ? tokens() : reply({ access_token: "at2", expires_in: 3600 });
    g.list = () => reply({ nextSyncToken: "t1", items: [gEvent("e1")] });

    const res = (await call(`/api/google/callback?code=abc&state=${state}`, { headers: { cookie } }))!;
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://notes.test/#/onboarding?google=connected");   // setup not finished: back to the setup guide
    const sess = res.headers.getSetCookie().find(c => c.startsWith("wmt_session="))!;
    expect(sess).toMatch(/HttpOnly/); expect(sess).toMatch(/SameSite=Lax/); expect(sess).toMatch(/Secure/);
    expect(res.headers.getSetCookie().some(c => c.startsWith("wmt_oauth_state=;") || /^wmt_oauth_state=; .*Max-Age=0/.test(c))).toBe(true);   // state is single-use

    const user = db.query("SELECT * FROM users").get() as any;
    expect(user).toMatchObject({ google_sub: "g-123", email: "new.user@example.com" });
    const conn = db.query("SELECT * FROM google_connections").get() as any;
    expect(conn.encrypted_refresh_token).not.toContain("1//new-refresh");
    expect(decryptSecret(conn.encrypted_refresh_token, `user:${user.id}`)).toBe("1//new-refresh");
    expect(conn.status).toBe("active");

    await waitFor(() => (db.query("SELECT sync_token t FROM google_connections").get() as any).t === "t1");
    expect(db.query("SELECT COUNT(*) n FROM calendar_events").get()).toEqual({ n: 1 });
    expect(g.to("/events/watch")).toHaveLength(1);

    // the session cookie now works
    const status = await (await call("/api/google/status", { headers: { cookie: sess.split(";")[0] } }))!.json() as any;
    expect(status.user.email).toBe("new.user@example.com");
    expect(status.connection.status).toBe("active");
    expect(JSON.stringify(status)).not.toContain("1//new-refresh");
  });

  test("the state cookie is single use and expires with the callback", async () => {
    const { state, cookie } = await startFlow();
    g.token = () => tokens({ refresh_token: undefined });
    await call(`/api/google/callback?code=abc&state=${state}`, { headers: { cookie } });
    g.token = () => tokens();
    const again = (await call(`/api/google/callback?code=abc&state=${state}`, { headers: { cookie: "" } }))!;
    expect(again.status).toBe(400);
  });

  test("ALLOWED_EMAIL_DOMAINS blocks other domains", async () => {
    process.env.ALLOWED_EMAIL_DOMAINS = "webmobtech.com";
    try {
      const { state, cookie } = await startFlow();
      g.token = () => tokens();
      expect((await call(`/api/google/callback?code=abc&state=${state}`, { headers: { cookie } }))!.status).toBe(403);
      expect(db.query("SELECT COUNT(*) n FROM users").get()).toEqual({ n: 0 });
    } finally { delete process.env.ALLOWED_EMAIL_DOMAINS; }
  });

  test("user declining consent returns to the app without an error page", async () => {
    const { cookie } = await startFlow();
    const res = (await call("/api/google/callback?error=access_denied", { headers: { cookie } }))!;
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("google=denied");
  });
});

describe("authenticated API", () => {
  test("GET /api/calendar/events requires sign-in", async () => {
    expect((await call("/api/calendar/events"))!.status).toBe(401);
    expect((await call("/api/calendar/events", { headers: { cookie: "wmt_session=forged" } }))!.status).toBe(401);
  });

  test("returns only the current user's events, sorted by start, filtered by from/to", async () => {
    const a = makeUser(), b = makeUser();
    g.list = () => reply({ nextSyncToken: "t", items: [
      gEvent("late", { start: { dateTime: "2026-12-20T10:00:00Z" }, end: { dateTime: "2026-12-20T11:00:00Z" } }),
      gEvent("early", { start: { dateTime: "2026-12-02T10:00:00Z" }, end: { dateTime: "2026-12-02T11:00:00Z" } }),
    ] });
    const { syncConnection } = await import("../src/gcal-sync.ts");
    await syncConnection(a.conn.id);
    g.list = () => reply({ nextSyncToken: "t", items: [gEvent("bs", { summary: "B only" })] });
    await syncConnection(b.conn.id);

    const all = await (await call("/api/calendar/events?from=2026-12-01&to=2026-12-31", { headers: { cookie: a.cookie } }))!.json() as any[];
    expect(all.map(e => e.google_event_id)).toEqual(["early", "late"]);
    expect(all[0]).toMatchObject({ meeting_url: "https://meet.google.com/abc-defg-hij", attendees: expect.any(Array), is_organizer: true, organizer_email: "boss@example.com" });
    expect(all[0]).not.toHaveProperty("raw");
    expect(JSON.stringify(all)).not.toContain("B only");

    const part = await (await call("/api/calendar/events?from=2026-12-10&to=2026-12-31", { headers: { cookie: a.cookie } }))!.json() as any[];
    expect(part.map(e => e.google_event_id)).toEqual(["late"]);
    const bs = await (await call("/api/calendar/events?from=2026-12-01&to=2026-12-31", { headers: { cookie: b.cookie } }))!.json() as any[];
    expect(bs.map(e => e.google_event_id)).toEqual(["bs"]);
  });

  test("meetings=1 returns only events that have a meeting link", async () => {
    const { cookie, conn } = makeUser();
    g.list = () => reply({ nextSyncToken: "t", items: [gEvent("with-link"), gEvent("no-link", { hangoutLink: undefined })] });
    await (await import("../src/gcal-sync.ts")).syncConnection(conn.id);
    const q = "from=2026-12-01&to=2026-12-31";
    const all = await (await call(`/api/calendar/events?${q}`, { headers: { cookie } }))!.json() as any[];
    const only = await (await call(`/api/calendar/events?${q}&meetings=1`, { headers: { cookie } }))!.json() as any[];
    expect(all.map(e => e.google_event_id).sort()).toEqual(["no-link", "with-link"]);
    expect(only.map(e => e.google_event_id)).toEqual(["with-link"]);
  });

  test("validates from/to", async () => {
    const { cookie } = makeUser();
    for (const q of ["from=garbage", "to=%3Cscript%3E", "from=2026-12-31&to=2026-12-01", "from=2020-01-01&to=2026-01-01"]) {
      expect((await call(`/api/calendar/events?${q}`, { headers: { cookie } }))!.status).toBe(400);
    }
  });

  test("sync, disconnect and logout need a session; cross-origin POSTs are blocked", async () => {
    expect((await call("/api/google/sync", { method: "POST" }))!.status).toBe(401);
    expect((await call("/api/google/disconnect", { method: "POST" }))!.status).toBe(401);
    const { cookie } = makeUser();
    expect((await call("/api/google/disconnect", { method: "POST", headers: { cookie, origin: "https://evil.example" } }))!.status).toBe(403);
    expect(db.query("SELECT COUNT(*) n FROM google_connections").get()).toEqual({ n: 1 });
  });

  test("Sync now runs a sync and reports the result; disconnect removes everything", async () => {
    const { cookie, conn } = makeUser();
    g.list = () => reply({ nextSyncToken: "t", items: [gEvent("e1")] });
    const r = await (await call("/api/google/sync", { method: "POST", headers: { cookie, origin: BASE } }))!.json() as any;
    expect(r).toMatchObject({ ok: true, mode: "full", status: "active" });
    expect(r.lastSyncedAt).toBeGreaterThan(0);
    const d = (await call("/api/google/disconnect", { method: "POST", headers: { cookie } }))!;
    expect(d.status).toBe(200);
    expect(db.query("SELECT COUNT(*) n FROM calendar_events").get()).toEqual({ n: 0 });
    expect(db.query("SELECT COUNT(*) n FROM google_connections WHERE id = ?").get(conn.id)).toEqual({ n: 0 });
    expect(((await (await call("/api/google/status", { headers: { cookie } }))!.json()) as any).connection).toBeNull();
  });

  test("Sync now is refused while the connection needs a reconnect", async () => {
    const { cookie, conn } = makeUser();
    db.query("UPDATE google_connections SET status='needs_reconnect' WHERE id=?").run(conn.id);
    expect((await call("/api/google/sync", { method: "POST", headers: { cookie } }))!.status).toBe(409);
  });
});

describe("secrets are never leaked", () => {
  test("logs and API responses contain no tokens, codes, or client secret", async () => {
    const logged: string[] = [];
    const orig = console.log; console.log = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); };
    try {
      const m = makeUser();
      g.token = () => reply({ error: "invalid_grant" }, 400);
      await (await import("../src/gcal-sync.ts")).syncConnection(m.conn.id);
      g.reset(); g.token = () => reply({ access_token: "SECRET-ACCESS", refresh_token: "SECRET-REFRESH", expires_in: 1, scope: CAL_SCOPE, id_token: "x" }, 400);
      const { state } = await (async () => { const r = (await call("/api/google/connect"))!; return { state: (r.headers.getSetCookie()[0].split(";")[0]).split("=")[1] }; })();
      const res = (await call(`/api/google/callback?code=SECRET-CODE&state=${state}`, { headers: { cookie: `wmt_oauth_state=${state}` } }))!;
      const everything = logged.join("\n") + (await res.text());
      for (const s of ["SECRET-ACCESS", "SECRET-REFRESH", "SECRET-CODE", "test-client-secret", "refresh-token-"]) expect(everything).not.toContain(s);
    } finally { console.log = orig; }
  });
});
